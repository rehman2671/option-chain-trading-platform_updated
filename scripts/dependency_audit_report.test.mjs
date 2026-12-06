import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAuditReport} from './dependency_audit_report.mjs';
const fixture=()=>({
 report:{auditReportVersion:2,vulnerabilities:{example:{name:'example',severity:'high',isDirect:true,range:'<2.0.0',nodes:['node_modules/example'],via:[{title:'Synthetic advisory',url:'https://example.invalid/advisory',range:'<2.0.0'}],fixAvailable:{name:'example',version:'2.0.0',isSemVerMajor:true}}},
 metadata:{vulnerabilities:{info:0,low:0,moderate:0,high:1,critical:0,total:1}}},
 lock:{packages:{'node_modules/example':{version:'1.0.0'}}}
});
test('retains exact locked version, advisory path, severity and major-upgrade requirement',()=>{
 const {report,lock}=fixture(),parsed=parseAuditReport(report,lock,'production');
 assert.equal(parsed.counts.high,1);
 assert.deepEqual(parsed.packages[0].nodes,[{path:'node_modules/example',version:'1.0.0',devOnly:false}]);
 assert.equal(parsed.packages[0].fixAvailable.isSemVerMajor,true);
});
test('refuses absent registry evidence and inconsistent counts',()=>{
 const {report,lock}=fixture();
 for(const raw of [null,{error:{code:'ENOTFOUND'}},{...report,metadata:{vulnerabilities:{...report.metadata.vulnerabilities,total:0}}}])
  assert.throws(()=>parseAuditReport(raw,lock,'all'));
});
test('refuses missing lockfile path or invalid severity breakdown',()=>{
 const {report,lock}=fixture();
 assert.throws(()=>parseAuditReport(report,{packages:{}},'all'));
 report.vulnerabilities.example.severity='critical';
 assert.throws(()=>parseAuditReport(report,lock,'all'));
});
test('preserves transitive advisory edges and dev-only classification',()=>{
 const {report,lock}=fixture();
 report.vulnerabilities.example.via=['transitive-example'];
 report.vulnerabilities.example.isDirect=false;
 lock.packages['node_modules/example'].dev=true;
 const p=parseAuditReport(report,lock,'all').packages[0];
 assert.deepEqual(p.via,[{dependency:'transitive-example'}]);
 assert.equal(p.nodes[0].devOnly,true);
 assert.equal(p.direct,false);
});
test('accepts genuine empty version-2 report only with matching zero counts',()=>{
 const {report,lock}=fixture();
 report.vulnerabilities={};report.metadata.vulnerabilities.high=0;report.metadata.vulnerabilities.total=0;
 assert.deepEqual(parseAuditReport(report,lock,'production').packages,[]);
});
