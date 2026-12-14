"""Bounded CI stages; only allowlisted sanitized JSON is eligible for upload.
No production credentials, publication, deployment or owner database access.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import shutil
import tempfile
import tarfile
import zipfile
import time
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parent.parent
OUT=ROOT/'backend/logs/phase137/pipeline'
BUNDLE=OUT/'bundle'


def write(name,data):
    BUNDLE.mkdir(parents=True,exist_ok=True)
    (BUNDLE/name).write_text(json.dumps(data,indent=2)+'\n')


class StageFailure(RuntimeError):
    def __init__(self, reason):
        self.safe_reason = reason
        super().__init__(reason.replace('_',' '))


def run(args,cwd=ROOT,allowed=(0,),timeout=1800,stage='command'):
    started=time.monotonic()
    try:
        p=subprocess.run([str(a) for a in args],cwd=cwd,capture_output=True,timeout=timeout)
    except subprocess.TimeoutExpired:
        if allowed is None:raise
        raise StageFailure(stage+'_timeout') from None
    except OSError:
        if allowed is None:raise
        raise StageFailure(stage+'_execution_failed') from None
    # Never echo raw build/test/scanner output. Retain only private ignored logs.
    OUT.mkdir(parents=True,exist_ok=True)
    (OUT/('command-'+str(time.time_ns())+'.log')).write_bytes(p.stdout+p.stderr)
    if allowed is not None and p.returncode not in allowed:raise StageFailure(stage+'_nonzero_exit')
    return p,round(time.monotonic()-started,3)


def tool(name):
    if name=='pnpm':
        return Path(os.environ.get('CI_TOOLS_DIR',str(ROOT/'.temp/ci-tools')))/'pnpm'/('pnpm.exe' if os.name=='nt' else 'pnpm')
    return Path(os.environ.get('CI_TOOLS_DIR',str(ROOT/'.temp/ci-tools')))/(name+('.exe' if os.name=='nt' else ''))


def reviewed_marker_fixture(row,file,history_repo=None):
    expected='backend/scripts/verification/verify-backend-image.py'
    if row.get('RuleID')!='private-key' or file!=expected or row.get('StartLine')!=39 or row.get('EndLine')!=39:return False
    if history_repo and row.get('Commit'):
        p=subprocess.run(['git','-C',str(history_repo),'show',row['Commit']+':'+expected],capture_output=True)
        if p.returncode:return False
        data=p.stdout
    else:
        data=(ROOT/expected).read_bytes()
    # Reviewed Phase13.1 verifier: four header-only marker literals on line39,
    # no key body. Any byte change requires review; no path-wide key suppression.
    return hashlib.sha256(data.replace(b'\r\n',b'\n')).hexdigest()=='eec36faac35ea2a1a7941757ec87a2154e2155ff12e46c90031d7271acdd90fa'


def backend(tests=None):
    wrapper=str(ROOT/'backend/mvnw.cmd') if os.name=='nt' else './mvnw'
    if os.environ.get('CI_MAVEN_HOME'):
        from maven_bootstrap import verified_launcher
        wrapper=str(verified_launcher(ROOT))
    elif os.environ.get('GITHUB_ACTIONS') == 'true':
        raise StageFailure('backend_verified_maven_bootstrap_missing')
    args=[wrapper,'-B','-ntp','--show-version','-e','verify','-DargLine=-Duser.timezone=UTC -Xmx1024m']
    if os.environ.get('CI_MAVEN_REPOSITORY'):
        args.extend(['--strict-checksums','-Dmaven.repo.local='+os.environ['CI_MAVEN_REPOSITORY']])
    if os.environ.get('CI_TEST_POSTGRES_IMAGE'):args.append('-Dstockflow.test.postgres-image='+os.environ['CI_TEST_POSTGRES_IMAGE'])
    if tests:args.append('-Dtest='+tests)
    from backend_diagnostics import execute
    try:
        counts,duration=execute(ROOT,OUT,run,args,tests)
    except Exception:
        path=OUT/'diagnostics/backend.json'
        reason=json.loads(path.read_text()).get('reason','failed') if path.exists() else 'execution_failed'
        raise StageFailure('backend_'+reason) from None
    write('backend.json',dict(counts,seconds=duration,scope=tests or 'full regression including PostgreSQL Testcontainers'))
    if not counts['tests'] or any(counts[k] for k in ('failures','errors','skipped')):raise StageFailure('backend_missing_skipped_or_failed_tests')


def password_focus_record(line):
    controls = {'CURRENT_PASSWORD', 'NEW_PASSWORD', 'CONFIRM_PASSWORD', 'SHOW_TOGGLE',
                'SUBMIT', 'VALIDATION_ALERT', 'OTHER'}
    types = {'PASSWORD', 'TEXT', 'OTHER'}
    row = json.loads(line)
    if (not isinstance(row, dict) or row.keys() != {'active', 'before', 'after', 'events'}
            or row['active'] not in controls or row['before'] not in types or row['after'] not in types):
        return None
    events = row['events']
    if not isinstance(events, list) or len(events) > 16:
        return None
    if not all(isinstance(event, list) and len(event) == 3 and event[0] in ('focusin', 'focusout')
               and event[1] in controls and event[2] in controls for event in events):
        return None
    return row


def emit_playwright_assertions(output):
    """Forward only validated, bounded browser diagnostics."""
    allowed = set(('toBe toEqual toStrictEqual toContain toContainEqual toMatch toMatchObject '
                   'toBeTruthy toBeFalsy toBeNull toBeUndefined toBeDefined toHaveLength '
                   'toBeGreaterThan toBeGreaterThanOrEqual toBeLessThan toBeLessThanOrEqual '
                   'toBeVisible toBeHidden toBeEnabled toBeDisabled toBeEditable toBeFocused '
                   'toBeChecked toBeEmpty toBeInViewport toHaveText toContainText toHaveValue '
                   'toHaveValues toHaveAttribute toHaveURL toHaveTitle toHaveCount toHaveClass '
                   'toHaveCSS toHaveId toHaveJSProperty toHaveAccessibleName toHaveAccessibleDescription toHaveRole').split())
    for line in output.decode('utf-8', errors='replace').splitlines()[:40]:
        try:
            if line.startswith('PLAYWRIGHT_PASSWORD_FOCUS ') and len(line) <= 2048:
                focus = password_focus_record(line.removeprefix('PLAYWRIGHT_PASSWORD_FOCUS '))
                if focus is not None:
                    print('PLAYWRIGHT_PASSWORD_FOCUS ' + json.dumps(focus, sort_keys=True))
                continue
            if not line.startswith('PLAYWRIGHT_ASSERTION '):
                continue
            row = json.loads(line.removeprefix('PLAYWRIGHT_ASSERTION '))
            if not isinstance(row, dict) or not row or row.keys() - {'file', 'line', 'matcher'}:
                continue
            file = row.get('file')
            if not isinstance(file, str) or not re.fullmatch(r'frontend/e2e/[A-Za-z0-9_./-]+\.spec\.ts', file):
                continue
            source = (ROOT/file).resolve(strict=True)
            if not source.is_relative_to((ROOT/'frontend/e2e').resolve()):
                continue
            if 'line' in row and (type(row['line']) is not int or not 1 <= row['line'] <= len(source.read_text(encoding='utf-8').splitlines())):
                continue
            if 'matcher' in row and row['matcher'] not in allowed:
                continue
            print('PLAYWRIGHT_ASSERTION ' + json.dumps(row, sort_keys=True))
        except (ValueError, TypeError, OSError):
            continue


def frontend(installed=False):
    node='node'
    steps=[('install',[str(tool('pnpm')),'install','--frozen-lockfile']),
           ('typecheck',[node,'node_modules/typescript/bin/tsc','-b']),
           ('lint',[node,'node_modules/eslint/bin/eslint.js','.']),
           ('unit',[node,'node_modules/vitest/vitest.mjs','run']),
           ('build',[node,'node_modules/vite/bin/vite.js','build']),
           ('browser-install',[node,'node_modules/@playwright/test/cli.js','install','chromium']),
           ('browser',[node,'node_modules/@playwright/test/cli.js','test','--config=playwright.ci.config.ts'])]
    measurements={}
    for name,args in steps:
        if installed and name=='install':continue
        if name=='browser-install':
            try:(OUT/'playwright-summary-reported.json').unlink(missing_ok=True)
            except OSError:pass
        try:
            _,measurements[name]=run(args,ROOT/'frontend',stage='frontend_'+name.replace('-','_'))
        except StageFailure:
            if name in ('browser-install','browser'):
                try:
                    report = subprocess.run([node,'scripts/ci-sanitized-reporter.cjs',name.replace('-','_')],
                                            cwd=ROOT/'frontend',capture_output=True,timeout=10)
                    emit_playwright_assertions(report.stdout)
                except (OSError,subprocess.TimeoutExpired):pass
            raise
    write('frontend.json',{'stages':measurements,'browser':'Chromium; session/workspace/posting recovery fixtures; no production TLS bypass'})


def secrets_scan(history_repo):
    findings=[];statuses=[];reviewed=[]
    # Scan source, never generated private logs, dependencies or test output.
    # Git history is independently scanned without path exclusions.
    with tempfile.TemporaryDirectory(prefix='stockflow-source-scan-') as directory:
        source=Path(directory)
        ignored={'.git','.temp','node_modules','target','dist','logs','test-results','playwright-report','__pycache__'}
        for current,dirs,files in os.walk(ROOT):
            dirs[:]=[d for d in dirs if d not in ignored and not (Path(current)/d).is_symlink()]
            for name in files:
                file=Path(current)/name
                if file.is_symlink():continue
                destination=source/file.relative_to(ROOT);destination.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(file,destination)
        for mode,extra in [('history',['git',str(history_repo),'--log-opts=--all']),('current',['dir',str(source)])]:
            report=OUT/('gitleaks-'+mode+'.json');OUT.mkdir(parents=True,exist_ok=True)
            p,_=run([tool('gitleaks'),*extra,'--config',ROOT/'ci/gitleaks.toml','--redact=100','--ignore-gitleaks-allow','--no-banner','--report-format=json','--report-path',report],allowed=(0,1))
            rows=json.loads(report.read_text()) if report.exists() else []
            if p.returncode==1 and not rows:raise StageFailure('secrets_unexplained_scanner_failure')
            for row in rows:
                file=row.get('File','').replace('\\','/')
                prefix=str(source).replace('\\','/')+'/'
                if file.startswith(prefix):file=file[len(prefix):]
                metadata={'scope':mode,'File':file,**{k:row.get(k) for k in ('RuleID','StartLine','Commit')}}
                if reviewed_marker_fixture(row,file,history_repo if mode=='history' else None):reviewed.append(dict(metadata,classification='exact SHA-256 reviewed header-marker source; no key body'))
                else:findings.append(metadata)
    write('secrets.json',{'findings':findings,'reviewed_markers':reviewed,'historical_original_report':'unavailable; unresolved; not waived by a clean reachable-history scan'})
    if findings:raise StageFailure('secrets_findings')


def images():
    import secrets
    prefix='stockflow-ci-'+secrets.token_hex(6)
    tags={key:prefix+':'+key for key in ('backend','frontend','migrator','postgres')}
    if os.environ.get('CI_TEST_POSTGRES_IMAGE'):tags['postgres']=os.environ['CI_TEST_POSTGRES_IMAGE']
    times={}
    for key,context,dockerfile,extra in [
        ('backend','backend','backend/Dockerfile',[]),
        ('frontend','frontend','frontend/Dockerfile.production',[]),
        ('migrator','deployment/migration','deployment/migration/Dockerfile',['--build-arg','BACKEND_IMAGE='+tags['backend']]),
        ('postgres','deployment/postgres','deployment/postgres/Dockerfile',[])]:
        if key=='postgres' and os.environ.get('CI_TEST_POSTGRES_IMAGE'):continue
        _,times[key]=run(['docker','build','-f',dockerfile,'-t',tags[key],*extra,context],stage='image_'+key)
    metadata={}
    for key,tag in tags.items():
        p,_=run(['docker','image','inspect',tag],stage='image_inspect_'+key);item=json.loads(p.stdout)[0]
        metadata[key]={'tag':tag,'id':item['Id'],'bytes':item['Size']}
    (OUT/'images.json').write_text(json.dumps(metadata))
    stages={}
    for key,context,file,target,extra in [('backend','backend','backend/Dockerfile','build',[]),('frontend','frontend','frontend/Dockerfile.production','build',[]),
        ('migrator','deployment/migration','deployment/migration/Dockerfile','compiler',['--build-arg','BACKEND_IMAGE='+tags['backend']])]:
        tag=prefix+':'+key+'-build-stage'
        run(['docker','build','--target',target,'-f',file,'-t',tag,*extra,context],stage='image_build_'+key);stages['build_'+key]={'tag':tag,'scope':'build-only'}
    (OUT/'build-stages.json').write_text(json.dumps(stages))
    write('images.json',{'images':metadata,'build_seconds':times,'published':False})


def audit(only_database=False):
    from audit_security import execute
    execute(ROOT,OUT,BUNDLE,run,tool,write,only_database)


def package():
    # Explicit release payloads only; never raw logs, source, images or secrets.
    required=['backend.json','frontend.json','secrets.json','images.json','npm-audit.json','container-audit.json','audit-status.json','smoke.json']
    if any(not (BUNDLE/n).is_file() for n in required):raise StageFailure('package_incomplete_validation_evidence')
    reports={n:json.loads((BUNDLE/n).read_text()) for n in required}
    if reports['audit-status.json'].get('status')!='PASS' or reports['container-audit.json'].get('complete') is not True:
        raise StageFailure('package_security_audit_not_passed')
    if reports['backend.json'].get('scope')!='full regression including PostgreSQL Testcontainers' or reports['backend.json'].get('tests',0)<441:
        raise StageFailure('package_full_regression_required')
    if reports['secrets.json'].get('findings') or any(v['severity'] in ('HIGH','CRITICAL') for v in reports['container-audit.json'].get('vulnerabilities',[])):
        raise StageFailure('package_security_findings')
    if any(reports['npm-audit.json'].get('counts',{}).get(s,0) for s in ('high','critical')) or any(reports['backend.json'].get(k,0) for k in ('errors','failures','skipped')):
        raise StageFailure('package_dependency_or_backend_failed')
    version=os.environ.get('CI_RELEASE_VERSION','v0.13.0-rc')
    if not re.fullmatch(r'v\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?',version):raise StageFailure('package_invalid_release_version')
    commit=os.environ.get('GITHUB_SHA','local-unpublished')
    if commit!='local-unpublished' and not re.fullmatch(r'[a-f0-9]{40}',commit):raise StageFailure('package_invalid_commit')
    stem='stockflow-'+version+'-'+commit[:12]
    jar=ROOT/'backend/target/stockflow-0.0.1-SNAPSHOT.jar'
    with zipfile.ZipFile(jar) as archive:
        for name in archive.namelist():
            if name.startswith('BOOT-INF/classes/') and re.search(r'(?i)(?:\.pem|\.key|\.secret|\.credentials|\.pgpass|\.log)$|(?:^|/)\.env',name):
                raise StageFailure('package_prohibited_jar_resource')
    jar_name=stem+'.jar';frontend_name=stem+'-frontend.tar.gz'
    shutil.copyfile(jar,BUNDLE/jar_name)
    with tarfile.open(BUNDLE/frontend_name,'w:gz') as archive:
        for file in sorted((ROOT/'frontend/dist').rglob('*')):
            if file.is_symlink():raise StageFailure('package_symlink_input')
            if file.is_file():
                if file.suffix not in ('.html','.js','.css','.svg','.png','.webp','.ico','.woff','.woff2'):raise StageFailure('package_unexpected_frontend_resource')
                archive.add(file,arcname=str(file.relative_to(ROOT/'frontend/dist')),recursive=False)
    write('candidate.json',{'version':version,'commit':commit,'delivery':'validated Java JAR and static frontend; no publication or deployment',
        'phase136':'CONDITIONAL PASS; encryption/offline/host-loss/schedule gates unresolved','historical_secret_findings':'unresolved'})
    allowed=set(required+['candidate.json',jar_name,frontend_name])
    if {p.name for p in BUNDLE.iterdir()}!=allowed:raise StageFailure('package_unexpected_artifact_path')
    if sum(p.stat().st_size for p in BUNDLE.iterdir())>100*1024*1024:raise StageFailure('package_artifact_size_limit')
    lines=[hashlib.sha256((BUNDLE/n).read_bytes()).hexdigest()+'  '+n for n in sorted(allowed)]
    (BUNDLE/'SHA256SUMS').write_text('\n'.join(lines)+'\n')
    print('Allowlisted checksummed release bundle prepared; nothing published or deployed')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('stage',choices=['backend','frontend','secrets','images','audit','package']);parser.add_argument('--tests');parser.add_argument('--installed',action='store_true');parser.add_argument('--database-only',action='store_true');parser.add_argument('--history-repo',default=str(ROOT));args=parser.parse_args()
    diagnostic=OUT/'diagnostics/pipeline.json';diagnostic.parent.mkdir(parents=True,exist_ok=True)
    diagnostic.write_text(json.dumps({'status':'RUNNING','stage':args.stage})+'\n')
    try:
        if args.stage=='backend':backend(args.tests)
        elif args.stage=='frontend':frontend(args.installed)
        elif args.stage=='secrets':secrets_scan(args.history_repo)
        elif args.stage=='audit':audit(args.database_only)
        else:globals()[args.stage]()
        diagnostic.write_text(json.dumps({'status':'PASS','stage':args.stage})+'\n')
        print(args.stage+': PASS')
    except Exception as error:
        reason=getattr(error,'safe_reason',type(error).__name__)
        diagnostic=OUT/'diagnostics/pipeline.json';diagnostic.parent.mkdir(parents=True,exist_ok=True)
        diagnostic.write_text(json.dumps({'status':'FAIL','stage':args.stage,'reason':reason})+'\n')
        detail='sanitized audit diagnostics are in the job summary' if hasattr(error,'safe_reason') else 'see private local logs'
        print(args.stage+': FAIL ('+reason+'); '+detail+'; no raw logs uploaded',file=sys.stderr);sys.exit(1)
