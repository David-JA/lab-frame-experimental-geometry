import { defineConfig } from 'vitest/config';
export default defineConfig({
  base: process.env.PAGES_BASE_PATH??'/',
  // Only imported sources belong to Pages. Avoid copying unreviewed files verbatim.
  publicDir:false,
  test:{include:['tests/**/*.test.ts']},
  server:{
    host:'127.0.0.1',
    // Vite 8 replaces rather than extends its deny list. Keep its defaults.
    fs:{deny:['.env','.env.*','*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc','.yarnrc.yml','**/.git/**','**/run/**','**/output/playwright/**','**/artifacts/**','**/*.{step,stp,brep,glb,gltf,stl}']}
  }
});
