/** Candidate-only compatibility smoke; no SMTP transport, credentials or network delivery. */
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
const transport=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'unix',disableFileAccess:true,disableUrlAccess:true});
try{
 const info=await transport.sendMail({from:'sender@example.invalid',to:'recipient@example.invalid',subject:'Synthetic notification compatibility test',text:'Not a trading signal. No delivery.'});
 assert.ok(Buffer.isBuffer(info.message));
 assert.deepEqual(info.envelope.to,['recipient@example.invalid']);
 assert.equal(info.envelope.from,'sender@example.invalid');
 const mime=info.message.toString('utf8');
 assert.match(mime,/Subject: Synthetic notification compatibility test/);
 assert.match(mime,/Not a trading signal\. No delivery\./);
 console.log('In-memory mail composition passed; no SMTP acceptance or delivery verified.');
}finally{transport.close();}
