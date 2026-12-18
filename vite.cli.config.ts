import { defineConfig } from 'vite';
import { execFileSync } from 'node:child_process';
import pkg from './package.json' with {type:'json'};

import { existsSync } from 'node:fs';
const exported='$Format:%H$';
let revision = /^[0-9a-f]{40}$/.test(exported)?exported.slice(0,12):'source';
try { if(existsSync('.git'))revision = execFileSync('git', ['describe','--always','--dirty'], {encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(); }
catch { /* exported tree without Git */ }

export default defineConfig({
  publicDir:false,
  define:{ __LABGEO_BUILD__: JSON.stringify(pkg.version+'+'+revision) },
  ssr:{noExternal:true,external:['playwright']},
  build:{
    ssr:'src/cli/main.ts', target:'node24', outDir:'build-cli',
    rollupOptions:{output:{entryFileNames:'labgeo.mjs'}}
  }
});
