"""python3 -B tests/mounts.py — disposable tmpfs roots in a private namespace."""
import http.client, json, os, signal, socket, subprocess as sp, sys, tempfile, time
from pathlib import Path
from contextlib import ExitStack
import test_acceptance as h

if len(sys.argv)==1:
    os.execvp('unshare',['unshare','-Urnm','--propagation','private',sys.executable,'-B',__file__,os.readlink('/proc/self/ns/mnt')])
assert os.readlink('/proc/self/ns/mnt')!=sys.argv[1] and os.getuid()==0
sp.run(['ip','link','set','lo','up'],check=True)


def unmount(folder):
    if os.path.ismount(folder) or folder.name=='alias' and folder.exists():
        sp.run(['umount','-l',folder],check=True)


def mount(folder, size='32m', bind=None):
    args=['--bind',bind] if bind else ['-t','tmpfs','-o','nodev,nosuid,noexec,size='+size,'tmpfs']
    sp.run(['mount',*args,folder],check=True)
    stack.callback(unmount,folder)


def start(reject=False,strict=True):
    global p,port,auth
    with socket.socket() as s:
        s.bind((h.HOST,0)); port=s.getsockname()[1]
    args=['setpriv','--bounding-set=-all','--no-new-privs','./hemofiles','--root',root,'--token-file',key,'--port',str(port),'--persist']
    p=sp.Popen(args+(['--mounted'] if strict else []),start_new_session=True)
    stack.callback(stop,p)
    if reject:
        assert p.wait(timeout=3)==1
        return
    for _ in range(100):
        assert p.poll() is None
        try:
            assert h.request(port,'GET','/healthz')[0]==200
            break
        except OSError: time.sleep(.02)
    auth={'Origin':f'http://{h.HOST}:{port}','X-Hemofiles':'1'}
    status,headers,_=h.request(port,'POST','/api/login',json.dumps({'token':key.read_text()}),auth)
    assert status==200
    auth['Cookie']=headers['Set-Cookie'].split(';')[0]


def stop(proc):
    if proc.poll() is None: h.stop(proc)


def api(route,data=None,status=200):
    code,_,body=h.request(port,'GET' if data is None else 'POST','/api/'+route,json.dumps(data) if data is not None else None,auth)
    assert code in status if isinstance(status,tuple) else code==status,(route,data,code,body[:256])
    return json.loads(body)


with ExitStack() as stack:
    base=Path(stack.enter_context(tempfile.TemporaryDirectory()))
    root,key=h.fixtures(base)
    (root/'.hemofiles-index').mkdir(mode=0o700)
    a,b,c=[root/name for name in h.VOLUMES]
    (a/'underlying').write_text('never expose')
    mount(a); mount(b); start(reject=True)
    with ExitStack() as alias:
        sp.run(['mount','--bind',a,c],check=True)
        alias.callback(sp.run,['umount',c],check=True)
        start(reject=True)
    mount(c,'2m'); start(reject=True,strict=False)
    for x in ['nested','alias','unsafe','locked','tree/empty','tree/sub']:
        (a/x).mkdir(parents=True)
    mount(a/'nested'); mount(a/'alias',bind=b)
    (a/'nested/secret').write_text('nested')
    (b/'secret').write_text('alias')
    (a/'unsafe/link').symlink_to(key)
    (a/'tree/sub/.été').write_bytes(b'abc\0')
    (a/'locked/file').write_text('keep')
    (a/'locked').chmod(0o555)
    (a/'readonly').write_text('keep'); (a/'readonly').chmod(0o444)
    start()
    for path in ['nested/secret','alias/secret','unsafe/link','underlying']:
        api('download?path='+h.HDD+'/'+path,status=404)
    for folder in ['unsafe','nested','alias']:
        api('copy',{'path':h.HDD+'/'+folder,'to':h.SSD+'/'+folder},(404,409))
        assert not (b/folder).exists()
    assert not api('list?path='+h.HDD+'/locked')['writable']
    for path in ['readonly','locked/file']:
        api('delete',{'path':h.HDD+'/'+path,'confirm':True},403)
        api('move',{'path':h.HDD+'/'+path,'to':h.SSD+'/gone'},403)
        assert (a/path).read_text()=='keep'
    # A protected mount is never listed; only its measured total is counted.
    (a/'holder/private').mkdir(parents=True); mount(a/'holder/private')
    (a/'holder/private/deep').mkdir()
    (a/'holder/private/deep/data').write_bytes(b'x'*1000); (a/'holder/private/link').symlink_to(key)
    held=lambda: next(x for x in api('list?path='+h.HDD)['entries'] if x['name']=='holder')
    assert (held()['size'],held()['partial'])==(0,True)
    cache=root/'.hemofiles-index'
    measure=lambda *paths: sp.run(['./hemofiles','--measure',cache,root,*paths]).returncode
    assert measure(h.HDD+'/holder/private')==0
    assert (held()['size'],held()['partial'])==(1000,False)
    inside=api('list?path='+h.HDD+'/holder')
    assert inside['entries']==[] and inside['omitted']==1 and not inside['pending']
    api('list?path='+h.HDD+'/holder/private',status=404)
    api('download?path='+h.HDD+'/holder/private/deep/data',status=404)
    assert (cache/'measured.json').stat().st_mode&0o777==0o600
    assert measure(h.HDD+'/holder/missing')==1 and held()['partial']
    assert measure('../escape')==2 and measure(h.HDD+'/../x')==2
    (cache/'measured.json').write_text('[{"path":1}'); assert held()['partial']
    src=h.HDD+'/tree'; dst=h.SSD+'/tree'
    api('copy',{'path':src,'to':src+'/sub/nest'},409)
    api('copy',{'path':src,'to':dst})
    assert (b/'tree/sub/.été').read_bytes()==b'abc\0' and (b/'tree/empty').is_dir()
    api('move',{'path':src,'to':dst},409)
    inode=(root/src).stat().st_ino
    result=api('move',{'path':src,'to':dst+'2'})
    recovery=root/result['recovery']
    assert not (root/src).exists() and recovery.stat().st_ino==inode
    assert (b/'tree2/sub/.été').read_bytes()==b'abc\0'
    (a/'file').write_text('single')
    file=api('move',{'path':h.HDD+'/file','to':h.SSD+'/other'})
    assert (root/file['recovery']).read_text()==(b/'other').read_text()=='single'
    assert not (a/'file').exists()
    stop(p); start()
    api('move',{'path':src,'to':dst+'2'},404)
    api('move',{'path':result['recovery'],'to':src})
    assert (root/src).stat().st_ino==inode
    with (a/'large').open('wb') as out: out.truncate(4*1024**2)
    api('move',{'path':h.HDD+'/large','to':h.EMMC+'/large'},507)
    assert (a/'large').exists() and not (c/'large').exists()
    # Interrupt an actual folder transfer after staging begins. Restart must
    # never replay it, serve the partial stage or move the original.
    bulk=a/'bulk'; bulk.mkdir()
    for n in range(2000): (bulk/str(n)).write_bytes(b'x'*256)
    conn=http.client.HTTPConnection(h.HOST,port,timeout=5)
    conn.request('POST','/api/move',json.dumps({'path':h.HDD+'/bulk','to':h.SSD+'/bulk'}),auth)
    deadline=time.monotonic()+4
    while True:
        partial=next((x for x in b.glob('.hf-stage-*') if any(x.iterdir())),None)
        if partial: break
        assert time.monotonic()<deadline
        time.sleep(.001)
    os.killpg(p.pid,signal.SIGKILL); p.wait(); conn.close()
    while sp.run(['pgrep','-g',str(p.pid)],stdout=sp.DEVNULL).returncode==0: time.sleep(.01)  # its worker holds the cache lock
    start()
    assert not (b/'bulk').exists() and len(list(bulk.iterdir()))==2000 and partial.exists()
    api('list?path='+h.SSD+'/'+partial.name,status=404)
    # Lose write permission on the source parent after the copy starts.
    # If publication succeeded this must be reported as partial, not success.
    parent=a/'container'; parent.mkdir(); bulk.rename(parent/'bulk')
    data={'path':h.HDD+'/container/bulk','to':h.SSD+'/second'}
    conn=http.client.HTTPConnection(h.HOST,port,timeout=20)
    conn.request('POST','/api/move',json.dumps(data),auth)
    deadline=time.monotonic()+5
    while not any(x!=partial and any(x.iterdir()) for x in b.glob('.hf-stage-*')):
        assert time.monotonic()<deadline
        time.sleep(.001)
    parent.chmod(0o555)
    response=conn.getresponse(); body=json.loads(response.read()); conn.close()
    assert response.status==409 and 'published' in body['error'],body
    assert len(list((parent/'bulk').iterdir()))==len(list((b/'second').iterdir()))==2000
    parent.chmod(0o755); stop(p); start()
    api('move',data,409)
    assert not list(parent.glob('.hf-recovery-*')) and (parent/'bulk').exists()
    # Replace the third root, then detach the first; never expose replacements.
    mount(c); api('volumes',status=503)
    sp.run(['umount',c],check=True)
    # The original mount becomes visible again.
    api('volumes')
    sp.run(['umount','-l',a],check=True)
    api('download?path='+h.HDD+'/underlying',status=503)
    stop(p); start(reject=True)
    print('PASS strict devices, bind alias, nested mounts, measured sizes, symlink, permissions, tree and file moves, recovery, ENOSPC, SIGKILL, no replay, detached root')
