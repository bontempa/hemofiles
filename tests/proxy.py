"""Synthetic sshd + OpenSSH private forwarding profile, no system auth files."""
import sys, http.client, json, os, pwd, shutil, socket, subprocess as sp, tempfile, time
from pathlib import Path
from contextlib import ExitStack
from textwrap import dedent
import test_acceptance as h


def port():
    with socket.socket() as s:
        s.bind((h.HOST,0))
        return s.getsockname()[1]


def start(args):
    p = sp.Popen(args, start_new_session=True, stdin=sp.DEVNULL, env={'PATH':os.environ['PATH']})
    stack.callback(h.stop,p)
    return p


def ready(p, host, num):
    for _ in range(100):
        assert p.poll() is None
        try:
            socket.create_connection((host,num),.5).close()
            return
        except OSError:
            time.sleep(.03)
    raise RuntimeError('listener unavailable')


if sys.argv[1:] not in ([], ['--execstart-only']):
    raise SystemExit('Usage: tests/proxy.py [--execstart-only]')
execstart_only = bool(sys.argv[1:])

with ExitStack() as stack:
    base = Path(stack.enter_context(tempfile.TemporaryDirectory()))
    root,key = h.fixtures(base)
    unit = Path('deploy/hemofiles.service').read_text()
    staged=base/'hemofiles.service'
    staged.write_text(unit.replace('/opt/hemofiles',str(Path.cwd())))
    sp.run(['systemd-analyze','verify','--recursive-errors=no',staged],check=True)
    cmd = next(x for x in unit.splitlines() if x.startswith('ExecStart=')).split('=',1)[1]
    app = port()
    ssh = None if execstart_only else port()
    argv = cmd.replace('/opt/hemofiles/hemofiles','./hemofiles').replace('/srv/hemofiles/roots',str(root)).replace('/etc/hemofiles/token',str(key)).replace('18765',str(app)).split()
    assert argv[-1] == '--mounted'
    # Only this subprocess sees the tmpfs mounts. Run the relocated ExecStart
    # unchanged after dropping capabilities. No app interpreter at runtime.
    mount_fixture = """
import os,sys,subprocess
assert os.readlink('/proc/self/ns/mnt') != sys.argv[1]
for path in sys.argv[2:5]:
    subprocess.run(['mount','-t','tmpfs','-o','nodev,nosuid,noexec,size=8m','tmpfs',path],check=True)
os.execvp('setpriv',['setpriv','--bounding-set=-all','--no-new-privs',*sys.argv[5:]])
"""
    service=start(['unshare','-Urm','--propagation','private',sys.executable,'-B','-c',mount_fixture,
                   os.readlink('/proc/self/ns/mnt'),*(root/x for x in h.VOLUMES),*argv])
    ready(service,h.HOST,app)
    bind=h.HOST
    if not execstart_only:
        bind='127.0.0.2'
        user=pwd.getpwuid(os.getuid()).pw_name
        for name in ('host','client','wrong'):
            sp.run(['ssh-keygen','-q','-N','','-t','ed25519','-f',base/name],check=True)
        known=base/'known'
        known.write_text(f'[{h.HOST}]:{ssh} '+(base/'host.pub').read_text())
        conf=base/'sshd'
        policy=Path('deploy/sshd.conf').read_text().replace('hemofiles-tunnel',user).replace('18765',str(app))
        conf.write_text(dedent(f'''\
    Port {ssh}
    ListenAddress {h.HOST}
    PidFile {base}/pid
    HostKey {base}/host
    AuthorizedKeysFile {base}/client.pub
    UsePAM no
    StrictModes no
    AllowUsers {user}
    ''')+policy)
        daemon=start([shutil.which('sshd'),'-D','-e','-f',conf])
        ready(daemon,h.HOST,ssh)
        # Different loopback IP only because client and host share a network namespace.
        cfg=Path('deploy/ssh_config').read_text().replace('files.internal.example',h.HOST).replace('hemofiles-tunnel',user).replace('18765',str(app)).replace('LocalForward 127.0.0.1','LocalForward '+bind)
        for name in ('wrong','client'):
            profile=base/'ssh'
            profile.write_text(cfg.replace('~/.ssh/hemofiles_ed25519',str(base/name))+f'    Port {ssh}\n    UserKnownHostsFile {known}\n    GlobalKnownHostsFile /dev/null\n    BatchMode yes\n')
            p=start(['ssh','-F',profile,'hemofiles-private'])
            if name=='wrong': assert p.wait(timeout=5)!=0
            else: ready(p,bind,app)
    def call(path,post=None,headers=None):
        c=http.client.HTTPConnection(bind,app,timeout=4)
        host=f'{h.HOST}:{app}'
        hdr={'Host':host,'Origin':'http://'+host,'X-Hemofiles':'1',**(headers or {})}
        c.request('POST' if post is not None else 'GET',path,None if post is None else json.dumps(post),hdr)
        r=c.getresponse(); r.payload=r.read(); c.close(); return r
    assert call('/healthz').status==200
    assert call('/api/volumes').status==401
    login={'token':key.read_text()}
    assert call('/api/login',login,{'Origin':'https://else.invalid'}).status==403
    r=call('/api/login',login)
    assert r.status==200
    hdr={'Cookie':r.headers['Set-Cookie'].split(';')[0]}
    assert call('/api/mkdir',{'path':h.HDD+'/via-proxy'},hdr).status==200
    listing=call('/api/list?path='+h.HDD,headers=hdr)
    assert json.loads(listing.payload)['entries'][0]['name']=='via-proxy'
    move=call('/api/move',{'path':h.HDD+'/via-proxy','to':h.SSD+'/arrived'},hdr)
    assert move.status==200 and json.loads(move.payload)['recovery'].startswith(h.HDD+'/.hf-recovery-')
    assert call('/api/list?path='+h.SSD+'/arrived',headers=hdr).status==200
    assert call('/api/list?path='+h.HDD+'/via-proxy',headers=hdr).status==404
    assert not (root/h.HDD/'via-proxy').exists()
    assert call('/api/logout',{},hdr).status==200
    assert call('/api/volumes',headers=hdr).status==401
    print('Packaged ExecStart: mounted loopback, app login, cross-volume move and revocation passed'
          if execstart_only else 'OpenSSH private forwarding, key rejection, app login, mutation and revocation passed')
