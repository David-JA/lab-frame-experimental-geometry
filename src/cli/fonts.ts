import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

export function chineseFont(){
  if(process.platform==='win32'&&existsSync(join(process.env.WINDIR??'C:\\Windows','Fonts','msyh.ttc')))return 'Microsoft YaHei';
  for(const family of ['Noto Sans CJK SC','Source Han Sans SC','Microsoft YaHei']){
    try {
      const actual=execFileSync('fc-match',['--format=%{family}',family],{encoding:'utf8',timeout:5000});
      if(actual.split(',').some(s=>s.trim()===family))return family;
    } catch {break;}
  }
  throw new Error('Chinese labels require Microsoft YaHei, Noto Sans CJK SC or Source Han Sans SC and fontconfig');
}
