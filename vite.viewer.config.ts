import {defineConfig} from 'vite';
import cli from './vite.cli.config.ts';

export default defineConfig({
  publicDir:false,define:cli.define,
  build:{
    lib:{entry:'src/cli/viewer-entry.ts',formats:['iife'],name:'labgeoViewer',fileName:()=>'viewer.js'},
    target:'es2022',outDir:'build-cli',emptyOutDir:false,
    // The isolated viewer includes Three.js and the viewport styles.
    chunkSizeWarningLimit:1200
  }
});
