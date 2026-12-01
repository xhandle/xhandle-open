// Deliberately synthetic CLI readiness fixture; never contacts a model.
const assert=require('node:assert/strict'),fs=require('node:fs');
const args=process.argv.slice(2);
if(args[0]==='--version'){console.log('2.1.326 (Claude Code)');process.exit(0);}
assert.deepEqual(args,['auth','status','--json']);
assert.equal(process.env.ANTHROPIC_API_KEY,undefined);assert.equal(process.env.OPENAI_API_KEY,undefined);
assert.equal(process.env.NODE_OPTIONS,undefined);assert.equal(fs.readdirSync(process.cwd()).length,0);
const mode=fs.readFileSync(process.env.HOME+'/fixture-mode','utf8');
if(mode==='timeout'){setInterval(()=>{},1000);return;}
if(mode==='malformed'){console.log('SYNTHETIC_PRIVATE_DIAGNOSTIC');process.exit(1);}
if(mode==='oversized'){process.stdout.write('SYNTHETIC_PRIVATE_DIAGNOSTIC'.repeat(5000),()=>process.exit(1));return;}
console.log(JSON.stringify({loggedIn:mode!=='logged-out',email:'synthetic-private@example.invalid',accessToken:'SYNTHETIC_PRIVATE_TOKEN'}));process.exit(mode==='logged-out'?1:0);
