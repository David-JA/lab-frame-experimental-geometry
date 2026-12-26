// The host supplies the location and expected identity. Never read either
// from a user scene. Bound both streams even without a Content-Length header.
function ensure(ok:boolean):asserts ok{
  if(!ok)throw Error('设备外观包损坏或版本不匹配');
}

async function bounded(stream:ReadableStream<Uint8Array>,limit:number){
  const reader=stream.getReader(),bytes=new Uint8Array(limit);
  let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      ensure(size+value.length<=limit);
      bytes.set(value,size);size+=value.length;
    }
  }finally{await reader.cancel()}
  return bytes.subarray(0,size);
}

export async function verifiedGzip(bytes:Uint8Array<ArrayBuffer>,length:number,sha256:string){
  const raw=await bounded(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),length);
  ensure(raw.length===length);
  const digest=await crypto.subtle.digest('SHA-256',raw);
  ensure(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===sha256);
  return raw;
}

// A content-addressed path lets the browser cache bytes between visits.
// Bypass a potentially damaged response only on the next explicit retry.
export function cachedAsset<M>(path:string,limit:number,decode:(bytes:Uint8Array<ArrayBuffer>)=>Promise<M>){
  let retry=false;
  return async(signal:AbortSignal)=>{
    try{
      const response=await fetch(path,{
        mode:'same-origin',redirect:'error',cache:retry?'reload':'default',
        signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
      });
      ensure(response.ok&&!!response.body&&Number(response.headers.get('content-length'))<=limit);
      const model=await decode(await bounded(response.body,limit));
      retry=false;
      return model;
    }catch(error){
      retry=!signal.aborted;
      throw error;
    }
  };
}
