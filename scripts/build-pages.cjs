'use strict';

const { cpSync, mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');

const argument = process.argv[2];
if (!argument) throw new Error('Indica un directorio de salida nuevo');
const output = resolve(argument);
const root = join(__dirname, '..');
const relay = process.env.PARTY_RELAY_ORIGIN || '';
if (relay && (!relay.startsWith('https://') || new URL(relay).origin !== relay)) {
  throw new Error('PARTY_RELAY_ORIGIN debe ser el origen HTTPS, sin ruta ni barra final');
}
mkdirSync(output);
cpSync(join(root, 'site'), output, { recursive: true });
cpSync(join(root, 'client'), join(output, 'play'), { recursive: true });
const config = { staticOnly: true, relayOrigin: relay };
writeFileSync(join(output, 'play', 'deployment.js'), 'window.partyDeployment = ' + JSON.stringify(config) + ';\n');
