import test from 'node:test';
import assert from 'node:assert/strict';
import {compareLockfiles,validateNodemailerUpgrade} from './dependency_fix_preview.mjs';
const fixture=()=>({name:'fixture',lockfileVersion:3,requires:true,packages:{'':{name:'fixture',dependencies:{example:'^1.0.0'}},'node_modules/example':{version:'1.0.0',resolved:'https://registry.npmjs.org/example/-/example-1.0.0.tgz',integrity:'sha512-YQ=='}}});
test('captures complete replacement entry without changing root manifest',()=>{
 const before=fixture(),after=structuredClone(before);
 const entry=after.packages['node_modules/example'];entry.version='1.0.1';entry.resolved='https://registry.npmjs.org/example/-/example-1.0.1.tgz';
 assert.deepEqual(compareLockfiles(before,after),[{path:'node_modules/example',before:'1.0.0',after:'1.0.1',entry}]);
});
test('rejects changed root requirements or lockfile metadata',()=>{
 const before=fixture(),after=structuredClone(before);after.packages[''].dependencies.example='^2.0.0';
 assert.throws(()=>compareLockfiles(before,after),/LOCKFILE_ROOT_CHANGED/);
 const other=structuredClone(before);other.name='other';assert.throws(()=>compareLockfiles(before,other),/LOCKFILE_METADATA_CHANGED/);
});
test('rejects replacement from unexpected registry or missing integrity',()=>{
 const before=fixture(),after=structuredClone(before);after.packages['node_modules/example'].resolved='https://example.invalid/file.tgz';
 assert.throws(()=>compareLockfiles(before,after),/UNVERIFIED_CANDIDATE_PACKAGE/);
 const other=structuredClone(before);delete other.packages['node_modules/example'].integrity;
 assert.throws(()=>compareLockfiles(before,other),/UNVERIFIED_CANDIDATE_PACKAGE/);
});
test('captures removal, insertion and unchanged cases',()=>{
 const before=fixture(),after=structuredClone(before);delete after.packages['node_modules/example'];
 after.packages['node_modules/new-example']={version:'1.0.0',resolved:'https://registry.npmjs.org/new-example/-/new-example-1.0.0.tgz',integrity:'sha512-YQ=='};
 assert.equal(compareLockfiles(before,before).length,0);
 const changes=compareLockfiles(before,after);assert.equal(changes.length,2);assert.equal(changes[0].entry,null);assert.equal(changes[1].before,null);
});

test('explicit nodemailer candidate permits only the declared direct major change',()=>{
 const before=fixture(),after=structuredClone(before);
 before.packages[''].dependencies.nodemailer='^9.0.4';
 after.packages[''].dependencies.nodemailer='10.6.4';
 assert.deepEqual(compareLockfiles(before,after,'nodemailer'),[]);
 assert.throws(()=>compareLockfiles(before,after),/LOCKFILE_ROOT_CHANGED/);
 after.packages[''].dependencies.example='^2.0.0';
 assert.throws(()=>compareLockfiles(before,after,'nodemailer'),/UNEXPECTED_MANIFEST_CHANGE/);
});
test('nodemailer upgrade rejects any different version or preexisting root requirement',()=>{
 const before={dependencies:{nodemailer:'^9.0.4'}};
 assert.throws(()=>validateNodemailerUpgrade(before,{dependencies:{nodemailer:'^10.6.4'}}),/UNEXPECTED_NODEMAILER_UPGRADE/);
 assert.throws(()=>validateNodemailerUpgrade(before,{dependencies:{nodemailer:'10.6.5'}}),/UNEXPECTED_NODEMAILER_UPGRADE/);
});
