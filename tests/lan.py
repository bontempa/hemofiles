"""Disposable LAN and Tailscale profiles. Set HEMO_TEST_NATIVE_ONLY=1 to omit browser checks."""
import ctypes, http.client, json, os, secrets, shlex, shutil, signal, socket, subprocess as sp, sys, tempfile, time
from contextlib import ExitStack
from pathlib import Path
import test_acceptance as h

# Fork into fresh namespaces before creating links or using the fixture IP.
def namespace(kind):
    return os.readlink('/proc/self/ns/'+kind)

if len(sys.argv)==1:
    os.execvp('unshare',['unshare','-Urnm','--propagation','private',sys.executable,'-B',__file__,namespace('net'),namespace('mnt')])
if not __debug__ or len(sys.argv)!=3 or namespace('net')==sys.argv[1] or namespace('mnt')==sys.argv[2] or os.getuid()!=0:
    raise RuntimeError('Requires fresh user, mount and network namespaces')
# ip uses netlink rather than the inherited sysfs mount.
if [i['ifname'] for i in json.loads(sp.check_output(['ip','-j','link']))]!=['lo']:
    raise RuntimeError('Refusing nonempty network namespace')
IP='10.20.4.10'
PORT=8085
ORIGIN=f'http://{IP}:{PORT}'
NATIVE_ONLY=os.environ.get('HEMO_TEST_NATIVE_ONLY')=='1'


def run(*args):
    sp.run(args,check=True)


def stop(p):
    if p.poll() is None:
        p.terminate()
        p.wait(timeout=5)


def mount(path):
    path.mkdir()
    run('mount','-t','tmpfs','-o','nodev,nosuid,noexec,size=8m','tmpfs',path)
    stack.callback(run,'umount','-l',path)


def synthetic_hash(password):
    lib=ctypes.CDLL('libcrypt.so.2')
    lib.crypt_gensalt.restype=lib.crypt.restype=ctypes.c_char_p
    salt=lib.crypt_gensalt(b'$2b$',10,None,0)
    assert salt
    result=lib.crypt(password.encode(),salt)
    assert result and len(result)==60
    return result


def local(status,route='/healthz'):
    # Server namespace only. No published loopback endpoint on the host.
    return sp.run([*enter,sys.executable,'-B','-c',
        'import http.client,sys;c=http.client.HTTPConnection("127.0.0.1",8085,timeout=2);c.request("GET",sys.argv[1]);sys.exit(c.getresponse().status!=int(sys.argv[2]))',
        route,str(status)],stderr=sp.DEVNULL).returncode==0


def launch(changes=None,reject=False):
    args=[(changes or {}).get(a,a) for a in command]
    # Map the outer test UID to an unprivileged account before applying
    # service hardening. Mapping root *after* dropping caps would fail.
    restricted=['unshare','-U','--map-user=1000','--map-group=1000','--keep-caps',
                'setpriv','--no-new-privs','--bounding-set=-all','--ambient-caps=-all','--inh-caps=-all']
    p=sp.Popen([*enter,*restricted,*args],stdout=log,stderr=log,start_new_session=True)
    stack.callback(stop,p)
    if reject:
        assert p.wait(timeout=4) in (1,2)
        return
    for _ in range(40):
        if p.poll() is not None:
            # Print only fixed, non-credential diagnostics.
            lines=log_path.read_text().splitlines()
            print([s for s in lines[-3:] if s.startswith(('bwrap:','Invalid private','Unsafe mount','Require matching','Require separate','Cannot open'))])
            raise RuntimeError('sandbox startup failed')
        if local(200): return p
        time.sleep(.04)
    raise TimeoutError('health')


def request(route,code,body=None,cookie=None,headers=None,src='10.20.4.23'):
    conn=http.client.HTTPConnection(IP,PORT,timeout=4,source_address=(src,0))
    try:
        hdr={'Origin':ORIGIN,'X-Hemofiles':'1','Content-Type':'application/json'} if body is not None else {}
        if cookie: hdr['Cookie']=cookie
        for k,v in (headers or {}).items():
            if v is None: hdr.pop(k,None)
            else: hdr[k]=v
        conn.request('POST' if body is not None else 'GET',route,json.dumps(body) if body is not None else None,hdr)
        response=conn.getresponse(); data=response.read()
        assert response.status==code,(route,response.status,code)
        assert 'Access-Control-Allow-Origin' not in response.headers
        assert password.encode() not in data and digest not in data
        return response.headers,data
    finally: conn.close()


def login():
    headers,_=request('/api/login',200,credentials)
    cookie=headers['Set-Cookie']
    assert 'HttpOnly' in cookie and 'SameSite=Strict' in cookie and 'Path=/api' in cookie
    return cookie.split(';')[0]


with ExitStack() as stack:
    base=Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
    log_path=base/'diagnostics'; log=stack.enter_context(log_path.open('wb'))
    run('ip','link','set','lo','up')
    remote=sp.Popen(['unshare','-n','sleep','180'])
    stack.callback(stop,remote)
    for _ in range(100):
        if os.readlink(f'/proc/{remote.pid}/ns/net') != namespace('net'): break
        time.sleep(.01)
    else: raise RuntimeError('namespace unavailable')
    enter=['nsenter','-t',str(remote.pid),'-n']
    run(*enter,'ip','link','set','lo','up')
    run('ip','link','add','phone','type','veth','peer','name','eth0')
    run('ip','link','set','eth0','netns',str(remote.pid))
    run('ip','link','set','phone','up')
    run(*enter,'ip','link','set','eth0','up')
    run(*enter,'ip','addr','add',IP+'/22','dev','eth0')
    for ip in ('10.20.4.23/22','10.20.6.5/22','10.20.8.2/24'):
        run('ip','addr','add',ip,'dev','phone')
    run(*enter,'ip','route','add','10.20.8.0/24','dev','eth0')
    runtime=base/'app'; runtime.mkdir()
    for name in ['hemofiles','web/app.js','web/client.js','web/client.wasm','web/style.css','web/index.html','web/favicon.svg','hemocore/search.js','hemocore/search.css','hemocore/ui.css','hemocore/ui.js']:
        (runtime/name).parent.mkdir(exist_ok=True)
        shutil.copy2(name,runtime/name)
    for name in h.VOLUMES: mount(base/name)
    disk=base/h.HDD
    cache=base/'cache'; cache.mkdir(mode=0o700)
    config=base/'config'; config.mkdir(mode=0o700)
    key=config/'login'; password=secrets.token_urlsafe(28); digest=synthetic_hash(password)
    credentials={'username':'fixture','password':password}
    record=b'fixture\n'+digest+b'\n'
    key.write_bytes(record);key.chmod(0o400)
    profile=Path('deploy/hemofiles-lan.service')
    run('systemd-analyze','verify','--recursive-errors=no',profile)
    template=profile.read_text().replace('\\\n',' ')
    command=shlex.split(next(line for line in template.splitlines() if line.startswith('ExecStart='))[10:])
    # Replace bind SOURCES only. In-sandbox paths, network, port and app args are unchanged.
    locations={'/opt/hemofiles':runtime,'/etc/hemofiles/lan':config,'/var/cache/hemofiles':cache,
               **{'/media/'+n:base/n for n in h.VOLUMES}}
    for i,word in enumerate(command):
        if word in ('--bind','--ro-bind') and command[i+1] in locations:
            command[i+1]=str(locations[command[i+1]])
    # Keep the deployment check from ever accepting accidental real bind sources.
    for i,word in enumerate(command):
        if word in ('--bind','--ro-bind') and command[i+1]!='/usr/lib':
            if not Path(command[i+1]).is_relative_to(base): raise RuntimeError('non-fixture bind')
    for change in ({'eth0':'lo'},{'22':'24'},{IP:'0.0.0.0'},{IP:'10.20.4.59'},
                   {'--mounted':'--persist'},{'--lan':'--bad'},{'--login-file':'--token-file'},
                   {str(cache):str(disk)},{str(base/h.SSD):str(disk)}):
        launch(change,True)
    for mode in (0o600,0o4400):
        key.chmod(mode); launch(reject=True)
    key.chmod(0o400); os.link(key,base/'hardlink'); launch(reject=True); (base/'hardlink').unlink()
    # Reject any private credential bind copied from the served device.
    (disk/'login').write_bytes(record); (disk/'login').chmod(0o400)
    launch({str(config):str(disk)},True); (disk/'login').unlink()
    key.rename(config/'original'); key.symlink_to('original'); launch(reject=True)
    key.unlink(); (config/'original').rename(key)
    for malformed in (record[:-1],record+b'\n',record.replace(b'$2b$',b'$1a$'),record.replace(b'$10$',b'$31$'),
                      b'fi\0ture\n'+digest+b'\n',b'fixture\n'+synthetic_hash('')+b'\n'):
        key.chmod(0o600); key.write_bytes(malformed); key.chmod(0o400); launch(reject=True)
    key.chmod(0o600); key.write_bytes(record); key.chmod(0o400)
    p=launch()
    # A different port must not let a second owner of the private cache start.
    launch({str(PORT):str(PORT+1)},reject=True)
    assert local(404,'/') and local(404,'/api/volumes')
    request('/healthz',404); request('/api/volumes',401); request('/',200,src='10.20.6.5')
    # Keep the same valid source and destination but route via a different interface.
    run('ip','link','add','other','type','veth','peer','name','otherpeer')
    run('ip','link','set','otherpeer','netns',str(remote.pid))
    run('ip','link','set','other','up'); run(*enter,'ip','link','set','otherpeer','up')
    run('ip','addr','add','172.21.5.2/30','dev','other')
    run(*enter,'ip','addr','add','172.21.5.1/30','dev','otherpeer')
    run('ip','route','add',IP+'/32','via','172.21.5.1','dev','other')
    try:
        with socket.create_connection((IP,PORT),.6,source_address=('10.20.4.23',0)):
            raise AssertionError('wrong-interface peer admitted')
    except (TimeoutError,ConnectionRefusedError,ConnectionResetError): pass
    run('ip','route','del',IP+'/32')
    request('/',200)
    # A later address/netmask mismatch must be noticed even without restart.
    run(*enter,'ip','addr','del',IP+'/22','dev','eth0')
    run(*enter,'ip','addr','add',IP+'/24','dev','eth0')
    try: request('/',200)
    except (ConnectionError,http.client.RemoteDisconnected): pass
    else: raise AssertionError('changed interface prefix accepted')
    run(*enter,'ip','addr','del',IP+'/24','dev','eth0')
    run(*enter,'ip','addr','add',IP+'/22','dev','eth0')
    request('/',200)
    run(*enter,'ip','route','replace','10.20.8.0/24','via','10.20.4.23','dev','eth0')
    try: request('/',200,src='10.20.8.2')
    except (ConnectionError,http.client.RemoteDisconnected): pass
    else: raise AssertionError('off-prefix peer admitted')
    for hname in ('Forwarded','X-Forwarded-For','X-Forwarded-Host','Via','X-Real-IP'):
        request('/',400,headers={hname:'127.0.0.1'})
    request('/',403,headers={'Host':'wrong.invalid'})
    request('/api/login',403,credentials,headers={'Origin':'http://127.0.0.1:8085'})
    request('/api/login',403,credentials,headers={'X-Hemofiles':None})
    request('/api/login',400,{'token':'fixture'})
    request('/api/login',401,{**credentials,'username':'not-fixture'})
    request('/api/login',401,{**credentials,'password':password+'\0ignored'})
    c1=login(); c2=login(); assert c1!=c2
    request('/api/volumes',401,cookie=c1)
    request('/api/volumes',401,cookie=c2,src='10.20.6.5')
    request('/api/volumes',200,cookie=c2)
    request('/api/volumes',400,cookie=c2+'; '+c2)
    request('/api/volumes',403,cookie=c2,headers={'Origin':'http://other.invalid'})
    (disk/'sample').write_bytes(b'private data')
    request('/api/download?path='+h.HDD+'/sample',401)
    request('/api/copy',200,{'path':h.HDD+'/sample','to':h.SSD+'/sample'},c2)
    assert (base/h.SSD/'sample').read_bytes()==b'private data'
    assert request('/api/download?path='+h.SSD+'/sample',200,cookie=c2)[1]==b'private data'
    request('/api/mkdir',403,{'path':h.HDD+'/bad'},c2,{'Origin':None}); assert not (disk/'bad').exists()
    request('/api/logout',200,{},c2); request('/api/volumes',401,cookie=c2)
    for _ in range(7): request('/api/login',401,{'username':'fixture','password':'wrong'})
    request('/api/login',429,credentials)
    stop(p); p=launch()
    previous=login(); stop(p); p=launch(); request('/api/volumes',401,cookie=previous)
    if not NATIVE_ONLY:
        env={k:os.environ[k] for k in ('PATH','CHROMIUM','NODE_PATH')}
        env.update(HOME=str(base),TMPDIR=str(base))
        sp.run(['node','tests/lan.cjs'],input=json.dumps([namespace('net'),credentials]),text=True,env=env,timeout=40,check=True)
        assert (disk/'mobile').is_dir()
    assert any(cache.iterdir())
    stop(p)
    # Passwordless profile: the same command without a credential or its bind.
    with_login=command[:]
    where=command.index('--login-file'); command[where:where+2]=['--passwordless']
    where=command.index('/config'); assert command[where-2]=='--ro-bind'; del command[where-2:where+1]
    for change in ({'eth0':'lo'},{'22':'24'},{IP:'0.0.0.0'},{'--lan':'--bad'},{'--mounted':'--persist'},{str(base/h.SSD):str(disk)}):
        launch(change,True)
    p=launch()
    assert local(404,'/') and local(404,'/api/volumes')
    for src in ('10.20.4.23','10.20.6.5'):
        headers,data=request('/api/volumes',200,src=src)
        assert json.loads(data)['open'] is True and 'Set-Cookie' not in headers
    try: request('/api/volumes',200,src='10.20.8.2')
    except (ConnectionError,http.client.RemoteDisconnected): pass
    else: raise AssertionError('off-prefix peer admitted without a password')
    request('/api/login',404,credentials); request('/api/logout',404,{})
    assert request('/api/download?path='+h.HDD+'/sample',200)[1]==b'private data'
    for headers in ({'Origin':None},{'Origin':'http://other.invalid'},{'Origin':'null'},{'X-Hemofiles':None},{'Host':'files.invalid'}):
        request('/api/mkdir',403,{'path':h.HDD+'/bad'},headers=headers)
    request('/api/volumes',403,headers={'Origin':'http://other.invalid'})
    request('/api/mkdir',400,{'path':h.HDD+'/bad'},headers={'X-Forwarded-For':IP})
    assert not (disk/'bad').exists()
    if not NATIVE_ONLY:
        sp.run(['node','tests/lan.cjs'],input=json.dumps([namespace('net'),None]),text=True,env=env,timeout=40,check=True)
        assert (disk/'open').is_dir()
    stop(p)
    # Named Tailscale devices. tailscale0 appears only after the server has started.
    TS='100.100.4.7'; NAME='fixture.example.ts.net'; DEVICE='100.100.4.9'; STRANGER='100.100.4.10'
    lan_only=command[:]; tail=['--tailscale',TS,NAME,DEVICE+',100.100.4.11']
    command[:]=with_login+tail; launch(reject=True)
    command[:]=lan_only+tail
    for change in ({TS:IP},{TS:'0.0.0.0'},{NAME:'Fixture.example'},{NAME:'fixture'},{tail[3]:''},{tail[3]:DEVICE+','},
                   {tail[3]:'10.20.4.23'},{tail[3]:TS},{tail[3]:DEVICE+' '+STRANGER},
                   {tail[3]:','.join([DEVICE]*17)},{'--tailscale':'--tailnet'}):
        launch(change,True)
    p=launch()
    def tailscale_up():
        run('ip','link','add','phonets','type','veth','peer','name','tailscale0')
        run('ip','link','set','tailscale0','netns',str(remote.pid))
        run('ip','link','set','phonets','up'); run(*enter,'ip','link','set','tailscale0','up')
        run(*enter,'ip','addr','add',TS+'/32','dev','tailscale0')
        run(*enter,'ip','route','add','100.64.0.0/10','dev','tailscale0')
        for ip in (DEVICE,STRANGER): run('ip','addr','add',ip+'/10','dev','phonets')
    def device(route,code,body=None,src=DEVICE,host=TS,**headers):
        global IP,ORIGIN
        saved=IP,ORIGIN; IP,ORIGIN=TS,f'http://{host}:{PORT}'
        try: return request(route,code,body,headers={'Host':f'{host}:{PORT}',**headers},src=src)
        finally: IP,ORIGIN=saved
    def refused(src):
        # The handshake completes, so the server itself has to refuse the peer.
        with socket.create_connection((TS,PORT),2,source_address=(src,0)) as s:
            try: s.sendall(f'GET /api/volumes HTTP/1.1\r\nHost: {TS}:{PORT}\r\n\r\n'.encode()); return s.recv(1)==b''
            except ConnectionError: return True
    for cycle in range(2):
        tailscale_up()
        for host in (TS,NAME,'fixture'):
            assert json.loads(device('/api/volumes',200,host=host)[1])['open'] is True
            device('/api/mkdir',200,{'path':f'{h.HDD}/ts{cycle}{host}'},host=host)
            assert (disk/f'ts{cycle}{host}').is_dir()
        assert refused(STRANGER)
        for host in (IP,'other','127.0.0.1'): device('/api/volumes',403,host=host)
        device('/api/mkdir',403,{'path':h.HDD+'/bad'},Origin=f'http://{IP}:{PORT}')
        device('/api/mkdir',403,{'path':h.HDD+'/bad'},Origin='http://other.invalid')
        device('/healthz',404); request('/api/volumes',200); request('/api/volumes',403,headers={'Host':f'{TS}:{PORT}'})
        if cycle==0: run('ip','link','del','phonets')  # Tailscale restarts under a running server
    assert device('/api/download?path='+h.HDD+'/sample',200)[1]==b'private data'
    # The listed address over Ethernet instead: a complete connection, still refused.
    run('ip','route','add',TS+'/32','via',IP,'dev','phone')
    run(*enter,'ip','route','add',DEVICE+'/32','via','10.20.4.23','dev','eth0')
    assert refused(DEVICE)
    run('ip','route','del',TS+'/32'); run(*enter,'ip','route','del',DEVICE+'/32')
    device('/api/volumes',200); assert not (disk/'bad').exists()
    stop(p)

    output=log_path.read_bytes()
    assert not any(value in output for value in (password.encode(),digest,b'fixture',c1.encode(),c2.encode()))
    print('PASS bwrap LAN profile: peer/device, exact origin/host, no forwarding, login format, session rotation/revocation, rate limit, health separation, private mounts, no credentials in logs; passwordless: peers, origin, no login routes; Tailscale: listed devices, late start, restart, wrong interface')
