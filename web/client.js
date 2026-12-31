// Host bridge for the Blood WASM slice ABI. No browser object crosses it.
let loading, client;
const encode = new TextEncoder(), decode = new TextDecoder('utf-8', {fatal:true});
export const clientReady = () => !!client;
export function loadClient() {
  return loading ??= (async () => {
    const response = await fetch('/client.wasm', {cache:'no-store', redirect:'error'});
    if (!response.ok) throw Error('File browser unavailable.');
    const {instance:{exports}} = await WebAssembly.instantiateStreaming(response);
    exports.__wasm_call_ctors();
    client = exports;
  })().catch(error => { loading = undefined; throw error; });
}

function callClient(op, value) {
  const {memory, blood_alloc:alloc, blood_free:free, files_call:call} = client;
  const input = encode.encode(JSON.stringify(value));
  const src = alloc(input.length,16) >>> 0;
  // Reserve room for list row plans and batched markup nodes up front.
  let cap = op===1 ? 4096 + 256*value.rows.length + input.length : op===10 ? 64 + 72*value.length : 4096;
  try {
    if (!src) throw Error('File browser memory unavailable.');
    new Uint8Array(memory.buffer,src,input.length).set(input);
    while (cap <= 8*1024*1024) {
      const allocated = cap, dest = alloc(allocated,16) >>> 0;
      if (!dest) throw Error('File browser memory unavailable.');
      try {
        const n = call(op,src,input.length,dest,cap) >>> 0;
        if (!n) throw Error('Invalid file browser response.');
        if (n <= cap) return JSON.parse(decode.decode(new Uint8Array(memory.buffer,dest,n)));
        cap = n;
      } finally { free(dest,allocated); }
    }
    throw Error('File browser response is too large.');
  } finally { if (src) free(src,input.length); }
}

export const files = {
  listing: value => callClient(1,value),
  selection: value => callClient(2,value),
  prompt: value => callClient(3,value),
  plan: value => callClient(4,value),
  finish: value => callClient(5,value),
  navigate: value => callClient(6,value),
  poll: value => callClient(7,value),
  viewerResponse: value => callClient(8,value),
  viewerPlan: value => callClient(9,value),
  markupNodes: value => callClient(10,value),
  headingTargets: value => callClient(11,value),
  excerptPlan: value => callClient(12,value),
  sourceClasses: value => callClient(13,value),
  quantities: value => callClient(14,value),
  session: value => callClient(20,value),
  places: value => callClient(21,value),
  listStatus: value => callClient(22,value),
  controls: value => callClient(23,value),
  edit: value => callClient(24,value)
};
