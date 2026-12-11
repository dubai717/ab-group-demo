import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chmod,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scanWithClamAv} from '../src/scan-clamav.js';

test('Only completed scanner verdicts become clean or rejected',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ab-scan-'));
 try{
  const executable=join(dir,'scanner');
  await writeFile(executable,'#!/bin/sh\ncase "$(cat)" in\n  clean) exit 0 ;;\n  rejected) exit 1 ;;\n  *) exit 2 ;;\nesac\n');
  await chmod(executable,0o700);
  assert.equal(await scanWithClamAv(Buffer.from('clean'),executable),'clean');
  assert.equal(await scanWithClamAv(Buffer.from('rejected'),executable),'rejected');
  await assert.rejects(scanWithClamAv(Buffer.from('unavailable'),executable));
  await assert.rejects(scanWithClamAv(Buffer.from('clean'),join(dir,'missing')));
 }finally{await rm(dir,{recursive:true,force:true});}
});
