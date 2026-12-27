"""Create a separate build using the current signed Firefox release for Windows."""
import os, shutil, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime

def run(*args, **kw):
    subprocess.run([str(x) for x in args],check=True,**kw)

def main():
    source=Path(__file__).resolve().parent
    target=source.parent.parent/('Vela-'+datetime.now().strftime('%Y%m%d-%H%M%S'))
    seven=Path(os.environ['ProgramFiles'])/'7-Zip'/'7z.exe'
    with tempfile.TemporaryDirectory(prefix='Vela-build-') as tmp:
        tmp=Path(tmp)
        setup=tmp/'Firefox.exe'
        run('curl.exe','--fail','--location','--proto','=https','--proto-redir','=https',
            '--retry','2','--output',setup,
            'https://download.mozilla.org/?product=firefox-latest-ssl&os=win64&lang=ru')
        env=dict(os.environ,VELA_SETUP=str(setup))
        run('powershell.exe','-NoProfile','-NonInteractive','-Command',
            "$s=Get-AuthenticodeSignature -LiteralPath $env:VELA_SETUP; "
            "if($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '(^|, )CN=Mozilla Corporation(,|$)'){throw 'Invalid Mozilla signature'}",env=env)
        run(seven,'x',setup,'-o'+str(tmp),'core\\*','-y')
        run(sys.executable,'-m','pip','install','--only-binary=:all:','--target',tmp/'deps',
            'pillow==13.0.0','resvg-py==0.6.0')
        folder=tmp/'Vela'
        shutil.copytree(source,folder/'source',ignore=shutil.ignore_patterns('__pycache__'))
        env['PYTHONPATH']=str(tmp/'deps')
        run(sys.executable,folder/'source'/'build.py',tmp/'core',env=env)
        for file in ('Update.cmd','README.txt'):
            shutil.copyfile(source.parent/file,folder/file)
        shutil.copytree(folder,target)
    print('New build:',target/'Vela.exe')
if __name__=='__main__':main()
