import {createHash,createCipheriv,randomBytes} from 'node:crypto'
import {writeFileSync} from 'node:fs'
const sha=x=>createHash('sha256').update(x).digest('hex')
const {TEST_GATE:gate,BLEND_RUNNER_KEY:runner,BLEND_PREVIEW_TOKEN:token,GITHUB_SHA:revision}=process.env
if(![gate,runner].every(x=>/^[a-f0-9]{64}$/.test(x))||!token||!/^[a-f0-9]{40}$/.test(revision))throw Error('configuration')
const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',Buffer.from(gate,'hex'),iv)
const sealed=Buffer.concat([c.update(token),c.final()])
writeFileSync('trial-config.mjs','export default '+JSON.stringify({sha:revision,end:Date.now()+6*3600000,runner:sha(runner),gate:sha(gate),sealed:sealed.toString('hex'),iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex')}),{mode:0o600})
