import {load_scene,SceneError} from '../core';
import {check,header,Incomplete,json,Output,read,response,validate} from './protocol';
import {edit,inspect,sceneSchemas,type Changes,type Query} from './scene';

import {scanSchemas,scan,type Plan} from './scan';
import {observations,exportSchema,detectorImage,detectorSchema,type DetectorRequest} from './observations';
import {drawAxes,axesSchema,type AxesRequest} from './axes';
import {screenshot,shotSchema} from './screenshot';
const schemas={...sceneSchemas,...scanSchemas,'export-observations':exportSchema,render:{oneOf:[axesSchema,detectorSchema]},screenshot:shotSchema};
const commands=Object.keys(schemas);
const [command='--help',...args]=process.argv.slice(2);
function dispatch(){
  if(['--help','--version','schema'].includes(command)){
    check(!args.length,'argv','Unexpected argument');
    if(command==='schema')return {requests:schemas,response};
    return command==='--version'?header:{commands,usage:[
      'create request.json --out NEW_DIR','edit scene.json request.json --out NEW_DIR',
      'inspect scene.json [query.json]','predict | scan scene.json poses.json --out NEW_DIR',
      'render scene.json | manifest.json view.json --out NEW_DIR',
      'screenshot scene.json camera.json --out NEW_DIR',
      'export-observations manifest.json public.json --out NEW_DIR','schema | --version | --help'
    ]};
  }
  check(Object.hasOwn(schemas,command),'command','Unknown command','UNKNOWN_COMMAND');
  const writing=command!=='inspect';
  const count=command==='create'?1:2;
  check(writing?args.length===count+2&&args[count]==='--out'&&args[count+1].trim():args.length===1||args.length===2,
    'argv','See --help for command arguments');
  const data=args[count-1]?read(args[count-1]):{api_version:1};
  const schema=schemas[command as keyof typeof schemas];
  if(command==='export-observations'){
    validate(schema,data);
    return observations(args[0],args[3]);
  }
  if(command==='render'){
    const r=validate<(AxesRequest|DetectorRequest)&{mode:string}>(schema,data);
    return r.mode==='axes'?drawAxes(load_scene(read(args[0])).save_state(),r as AxesRequest,args[3])
      :detectorImage(args[0],r as DetectorRequest,args[3]);
  }
  const scene=command==='create'?undefined:load_scene(read(args[0])).save_state();
  if(command==='screenshot')return screenshot(scene!,data,args[3]);
  if(command==='inspect')return inspect(scene!,validate<Query>(schema,data));
  if(command==='scan'||command==='predict')return scan(command,scene!,validate<Plan>(schema,data),args[count+1]);
  const result=edit(scene,validate<Changes>(schema,data));
  const out=new Output(args[count+1]);
  out.write('scene.json',json(result.c));
  out.finish(command,result.summary);
  return result.summary;
}
try {
  const summary=await dispatch();
  const manifest=commands.includes(command)&&command!=='inspect'?'manifest.json':undefined;
  process.stdout.write(json({...header,command,status:'complete',summary,manifest}));
} catch(e){
  const unresolved=e instanceof Incomplete,invalid=e instanceof SceneError;
  const error=invalid?e.toJSON():{
    code:unresolved?'UNRESOLVED':'RUNTIME_ERROR',path:'',message:e instanceof Error?e.message:String(e),
    frame_id:unresolved?e.frame_id:undefined};
  process.exitCode=invalid?2:unresolved?3:4;
  // Failure diagnostics may contain unavailable numeric estimates. Preserve the
  // error envelope and encode those as null. Success paths use strict json().
  process.stdout.write(JSON.stringify({...header,command:command.trim()||'unknown',status:'error',error,summary:unresolved?e.details:{}})+'\n');
}
