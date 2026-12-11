import { spawn } from 'node:child_process';

export function scanWithClamAv(bytes:Buffer, executable='clamscan'):Promise<'clean'|'rejected'>{
 return new Promise((resolve,reject)=>{
  const child=spawn(executable,['--no-summary','--alert-exceeds-max=yes','-'],{
   stdio:['pipe','ignore','ignore'],timeout:60_000,killSignal:'SIGKILL',
  });
  child.once('error',reject);
  child.stdin.on('error',reject);
  child.once('close',(code,signal)=>{
   if(!signal&&code===0)resolve('clean');
   else if(!signal&&code===1)resolve('rejected');
   else reject(Error('ClamAV did not return a scan verdict'));
  });
  child.stdin.end(bytes);
 });
}
