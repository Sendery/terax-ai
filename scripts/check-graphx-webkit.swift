// macOS-only functional check. Run from the repository root with an existing Swift SDK.
// Own nonpersistent WKWebView, prohibited activation, unshown offscreen window.
// --baseline removes only the two exact asset CSP sources to reproduce the old failure.

import Cocoa
import WebKit
import Foundation

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let assets = root.appendingPathComponent("public/graphx")
let token = UUID().uuidString
let nextToken = UUID().uuidString
let baseline = CommandLine.arguments.contains("--baseline")
let composite = CommandLine.arguments.contains("--composite")
let revisions = CommandLine.arguments.contains("--revisions")
let rawCSP = CommandLine.arguments.contains("--raw-csp")
let panelFit = CommandLine.arguments.contains("--panel-fit")
let baselineStyles = CommandLine.arguments.contains("--baseline-styles")
let allowedScripts = "tauri://localhost/graphx/engine.js tauri://localhost/graphx/frame.js"
let rawConfig = try! Data(contentsOf:root.appendingPathComponent("src-tauri/tauri.conf.json"))
let settings = try! JSONSerialization.jsonObject(with:rawConfig) as! [String:Any]
let appSettings = settings["app"] as! [String:Any]
let securitySettings = appSettings["security"] as! [String:Any]
let originalCSP = securitySettings["csp"] as! String
let responseCSP = baseline ? originalCSP.replacingOccurrences(of:" " + allowedScripts,with:"") : originalCSP
let fixture = revisions ? """
<!doctype html><html><head><meta charset="utf-8"><style>
iframe[data-terax-capture-frame]{width:800px;height:600px;border:0}
</style></head><body><div id="results"></div>
<script src="tauri://localhost/rasterize-fixture.js"></script></body></html>
""" : """
<!doctype html><html><head><meta charset="utf-8"></head><body><div id="results"></div>
\(composite ? "<canvas id=\"native\" width=\"1000\" height=\"800\" style=\"position:absolute;left:0;top:0;width:1000px;height:800px\"></canvas><section id=\"panel\" data-terax-capture-foreground style=\"position:absolute;left:40px;top:40px;background:white;overflow:hidden\"><div style=\"height:32px;background:rgb(255,165,0)\">Graph panel toolbar</div>" : "")
<iframe id="frame" sandbox="allow-scripts" style="width:800px;height:600px;border:0;display:block" src="tauri://localhost/graphx/index.html#\(token)"></iframe>
\(composite ? "<script src=\"tauri://localhost/rasterize-fixture.js\"></script>" : "")
\(composite ? "</section><div role=\"menu\" style=\"position:absolute;left:60px;top:90px;width:90px;height:30px;background:rgb(0,0,255)\"></div>" : "")
<script src="tauri://localhost/fixture.js"></script></body></html>
"""
let fixtureJS = """
let frame=document.getElementById('frame');
const native=document.getElementById('native');if(native){const ctx=native.getContext('2d');ctx.fillStyle='rgb(255,0,0)';ctx.fillRect(0,0,1000,800);}
let token='\(token)',revision=1,retired=null;
const nextToken='\(nextToken)',received=new Set(),checks=[];
let sourceRefusals=0,tokenRefusals=0,wrongRevision=false,finished=false;
const spec={title:'WK GraphX',lang:'en',nodes:[{id:'a',label:'Interface',shape:'decision',kind:'service',fill:'#cc8844',color:'#008855'},{id:'b',label:'Store',shape:'datastore'}],edges:[{id:'e',from:'a',to:'b',label:'Write',color:'#008855'}],flows:[{id:'flow',title:'Request',participants:['a','b'],messages:[{id:'m',from:'a',to:'b',label:'Write',kind:'sync'}]}]};
const fitOwner=frame.contentWindow;
if(\(panelFit ? "true" : "false"))spec.tour={title:'Review',steps:[{title:'Read the diagram',body:'Keep this tour below the graph.'}]};
function result(passed,reason){if(finished)return;finished=true;window.webkit.messageHandlers.diagnostic.postMessage({kind:'result',passed,reason,checks,sourceRefusals,tokenRefusals,wrongRevision});}
window.addEventListener('message',async e=>{
 if(e.source!==frame.contentWindow){sourceRefusals++;return;}
 if(e.data?.token!==token){tokenRefusals++;return;}
 if(e.data.type==='terax:graphx:ready'&&!received.has(revision)){
  received.add(revision);
  frame.contentWindow.postMessage({type:'terax:graphx:render',token:'retired-'+token,revision:999,theme:'light',spec:{...spec,title:'STALE'}},'*');
  frame.contentWindow.postMessage({type:'terax:graphx:render',token,documentId:'wk-document-'+revision,revision,theme:'light',spec:revision===2?{...spec,initialView:'flow:flow'}:spec},'*');
 }
 if(e.data.type==='terax:graphx:rendered'){
  if(e.data.revision!==revision){wrongRevision=true;result(false,'wrong revision acknowledged');return;}
  if(\(panelFit ? "true" : "false")){
   frame.style.width='640px';frame.style.height='440px';
   setTimeout(()=>frame.contentWindow.postMessage({type:'test:measure-fit',token,revision},'*'),200);
   return;
  }
  for(const stale of [{token:'retired-token'},{documentId:'retired-document'},{revision:revision-1}])
   frame.contentWindow.postMessage({type:'terax:graphx:capture',token,documentId:'wk-document-'+revision,revision,requestId:'retired-request',...stale},'*');
  frame.contentWindow.postMessage({type:'terax:graphx:capture',token,documentId:'wk-document-'+revision,revision,requestId:'capture-'+revision},'*');
 }
 if(e.data.type==='terax:graphx:error'){setTimeout(()=>result(false,'render: '+e.data.reason),700);}
 if(e.data.type==='terax:graphx:capture-error'){result(false,'frame snapshot failed');}
 if(e.data.type==='terax:graphx:captured'){
  if(e.data.requestId!=='capture-'+revision||e.data.documentId!=='wk-document-'+revision||e.data.revision!==revision){result(false,'stale snapshot accepted');return;}
  window.webkit.messageHandlers.diagnostic.postMessage({kind:'snapshot',revision,width:e.data.width,height:e.data.height,bytes:e.data.png?.length,receipt:e.data.receipt,png:e.data.png});
  if(!e.data.png?.startsWith('data:image/png;base64,')||e.data.png.length<1000||e.data.receipt?.nodes!==(revision===2?4:2)){result(false,'invalid PNG');return;}
  if(\(composite ? "true" : "false")){
   try { await checkComposite(e.data.png); } catch(error) {result(false,'compositor: '+String(error));return;}
  }
  frame.contentWindow.postMessage({type:'test:inspect',token,revision},'*');
 }
 if(e.data.type==='test:fit'){
  checks.push(e.data);
  if(checks.length===1){
   frame.style.width='680px';frame.style.height='700px';
   setTimeout(()=>frame.contentWindow.postMessage({type:'test:measure-fit',token,revision},'*'),200);
  }else{
   const [small,large]=checks;
   const fit=checks.every(c=>c.tourHeight>0&&c.tourScroll<=c.tourClient+1&&Math.abs(c.bottom-c.height)<=2&&c.stageTop>=c.barBottom-1&&c.tourTop>=c.stageBottom-1&&c.svgHeight>100&&Math.abs(c.svgWidth-(c.width-2))<=2);
   result(fit&&large.svgHeight-small.svgHeight>=250&&large.svgWidth-small.svgWidth>=38&&frame.contentWindow===fitOwner&&token==='\(token)'&&revision===1&&received.size===1,'same-frame live panel resize with natural tour');
  }
 }
 if(e.data.type==='test:checked'){
  checks.push(e.data);
  if(revision===1){
   retired=frame;
   frame=document.createElement('iframe');
   frame.sandbox='allow-scripts';frame.style='width:500px;height:350px;border:0;display:block';
   token=nextToken;revision=2;
   frame.src='tauri://localhost/graphx/index.html#'+token;
   (document.getElementById('panel')||document.body).appendChild(frame);
   retired.contentWindow.postMessage({type:'test:late',token},'*');
  }else{
   setTimeout(()=>{
    const valid=checks.length===2&&checks.every(c=>c.parentBlocked&&c.networkBlocked&&!c.inlineExecuted&&!c.unlistedExecuted&&c.tauri==='undefined'&&c.nodeCount===(c.revision===2?4:2)&&c.pathCount>5&&c.title==='WK GraphX'&&c.svgWidth>c.width*0.8&&c.svgHeight>100&&c.buttonRadius>=4&&!c.fontFamily.includes('Times')&&c.nodeFill==='rgb(204, 136, 68)'&&(c.revision===1?c.lateFlowFill==='color(srgb 0.9 0.953333 0.933333)':c.visibleFill==='color(srgb 0.9 0.953333 0.933333)')&&(\(rawCSP ? "true" : "false")||c.unauthorizedStyle===''));
    const resized=checks[0]?.flow===false&&checks[1]?.flow===true&&checks[0]?.width===800&&checks[0]?.height===600&&checks[1]?.width===500&&checks[1]?.height===350;
    result(valid&&resized&&sourceRefusals>0&&tokenRefusals>0&&!wrongRevision,'opaque WK custom-scheme renderer, CSP and stale messages');
    retired?.remove();frame.remove();
   },150);
  }
 }
});
async function checkComposite(png){
 document.body.style='margin:0;width:1000px;height:800px;overflow:hidden';
 const panel=document.getElementById('panel');
 if(!panel||frame.parentElement!==panel)throw Error('fixture frame owner changed');
 if(retired)retired.style.display='none';
 const lease={root:frame,snapshot:png,current:()=>true,dispose(){}};
 for(const [target,element] of [['window',document.body],['pane',panel]]){
  const capture=await TeraxCapture.rasterizeElement(element,{frameLeases:[lease]});
  const encoded=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(capture.blob);});
  const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=encoded;});
  const sample=document.createElement('canvas');sample.width=capture.width;sample.height=capture.height;
  const context=sample.getContext('2d');context.drawImage(image,0,0);
  const scale=capture.width/element.getBoundingClientRect().width;
  const pixel=(x,y)=>Array.from(context.getImageData(Math.floor(x*scale),Math.floor(y*scale),1,1).data).slice(0,3).join(',');
  window.webkit.messageHandlers.diagnostic.postMessage({kind:'snapshot',target,revision,png:encoded,width:capture.width,height:capture.height});
  if(target==='window'&&(pixel(10,10)!=='255,0,0'||pixel(450,60)!=='255,165,0'||pixel(75,110)!=='0,0,255'||pixel(55,180)==='255,0,0'))throw Error('wrong native/panel/frame/menu order '+[pixel(10,10),pixel(450,60),pixel(75,110),pixel(55,180)].join(';'));
  if(target==='pane'&&(pixel(400,20)!=='255,165,0'||pixel(15,140)==='255,0,0'))throw Error('blank graph pane');
 }
}
frame.addEventListener('load',()=>frame.contentWindow.postMessage({type:'terax:graphx:hello',token},'*'));
"""
let diagnostics = """
(() => {
 const send=(kind,data)=>{try{window.webkit.messageHandlers.diagnostic.postMessage({kind,data,url:location.href,main:window===top});}catch{}};
 window.addEventListener('error',e=>send('error',{message:e.message,filename:e.filename,line:e.lineno}));
 window.addEventListener('unhandledrejection',e=>send('rejection',String(e.reason)));
 window.addEventListener('securitypolicyviolation',e=>send('csp',{directive:e.violatedDirective,blocked:e.blockedURI,policy:e.originalPolicy}));
 // An unshown WK view does not service animation frames. Exercise the engine's
 // supported reduced-motion branch without changing its source or security.
 const originalMatchMedia=window.matchMedia.bind(window);
 window.matchMedia=query=>query==='(prefers-reduced-motion: reduce)' ? {matches:true,media:query,addListener(){},removeListener(){}} : originalMatchMedia(query);
 if(window===top)return;
 window.addEventListener('message',async e=>{
  if(e.source!==parent)return;
  // Unshown WK views pause CSS transitions too; finish only fixture animations
  // before sampling pixels so their initial interpolation is not mistaken for CSS failure.
  if(e.data?.type==='test:table'){
   for(const animation of document.getAnimations())try{animation.finish();}catch{}
   const node=document.querySelector('.gx-node.fam-table[data-id="N0"]');
   const lanes=[...document.querySelectorAll('.gx-lane')];
   const lane=lanes.find(item=>item.dataset.id.endsWith('lane0'));
   const a=node?.querySelector('.gx-card')?.getBoundingClientRect();
   const b=lane?.querySelector('.gx-gbox')?.getBoundingClientRect();
   const inside=a&&b&&a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1;
   const header=node?.querySelector('.gx-shhead');
   const other=document.querySelector('.gx-node.fam-table[data-id="N1"] .gx-shhead');
   const tint=header&&other&&getComputedStyle(node).getPropertyValue('--gx-c').trim()==='#cc4400'&&
     getComputedStyle(header).fill!==getComputedStyle(other).fill;
   parent.postMessage({type:'test:table',inside,tint,lanes:lanes.length},'*');
  }
  if(e.data?.type==='terax:graphx:capture')
   for(const animation of document.getAnimations())try{animation.finish();}catch{}
  if(e.data?.type==='test:measure-fit'&&e.data.token===location.hash.slice(1)){
   const stage=document.querySelector('.gx-stage'),bar=document.querySelector('.gx-bar'),tour=document.querySelector('.gx-tour'),svg=document.querySelector('.gx-svg');
   const a=stage.getBoundingClientRect(),b=bar.getBoundingClientRect(),t=tour.getBoundingClientRect(),v=svg.getBoundingClientRect();
   parent.postMessage({type:'test:fit',token:e.data.token,revision:e.data.revision,width:innerWidth,height:innerHeight,svgWidth:v.width,svgHeight:v.height,stageTop:a.top,stageBottom:a.bottom,barBottom:b.bottom,tourTop:t.top,tourHeight:t.height,tourClient:tour.clientHeight,tourScroll:tour.scrollHeight,bottom:t.bottom},'*');
   return;
  }
  if(e.data?.type==='test:late'){parent.postMessage({type:'terax:graphx:rendered',token:e.data.token,revision:2},'*');return;}
  if(e.data?.type!=='test:inspect'||e.data.token!==location.hash.slice(1))return;
  let parentBlocked=false,networkBlocked=false;
  try{parent.document.body.innerHTML;}catch{parentBlocked=true;}
  try{await fetch('https://example.com/graphx-boundary');}catch{networkBlocked=true;}
  const unauthorizedStyle=document.createElement('style');unauthorizedStyle.textContent='.gx{--untrusted-csp-test:injected}';document.head.appendChild(unauthorizedStyle);
  const inline=document.createElement('script');inline.textContent='window.BAD_INLINE=true';document.head.appendChild(inline);
  const other=document.createElement('script');other.src='tauri://localhost/graphx/not-allowed.js';document.head.appendChild(other);
  parent.postMessage({type:'terax:graphx:rendered',token:'retired-token',revision:e.data.revision},'*');
  const visibleSVG=Array.from(document.querySelectorAll('.gx-svg')).find(svg=>getComputedStyle(svg).display!=='none');
  const initialNodeCount=document.querySelectorAll('.gx-node').length;
  let lateFlowFill=null;
  if(e.data.revision===1){
   document.querySelector('[data-view="flow:flow"]').click();
   await new Promise(resolve=>setTimeout(resolve,0));
   for(const animation of document.getAnimations())try{animation.finish();}catch{}
   lateFlowFill=getComputedStyle(document.querySelector('.gx-seq .gx-node .gx-card')).fill;
   document.querySelector('[data-view="graph"]').click();
   for(const animation of document.getAnimations())try{animation.finish();}catch{}
  }
  setTimeout(()=>parent.postMessage({
   type:'test:checked',token:e.data.token,revision:e.data.revision,parentBlocked,networkBlocked,
   inlineExecuted:!!window.BAD_INLINE,unlistedExecuted:!!window.BAD_UNLISTED,tauri:typeof window.__TAURI_INTERNALS__,
   nodeCount:initialNodeCount,lateFlowFill,pathCount:document.querySelectorAll('svg path').length,
   title:document.querySelector('.gx-svg')?.getAttribute('aria-label'),width:innerWidth,height:innerHeight,
   svgWidth:visibleSVG?.getBoundingClientRect().width,
   svgHeight:visibleSVG?.getBoundingClientRect().height,
   flow:visibleSVG?.classList.contains('gx-seq'),
   visibleFill:getComputedStyle(visibleSVG.querySelector('.gx-node .gx-card')||visibleSVG.querySelector('.gx-node path, .gx-node rect, .gx-node polygon')).fill,
   nodeFill:getComputedStyle(document.querySelector('.gx-node .gx-card')||document.querySelector('.gx-node path, .gx-node rect, .gx-node polygon')).fill,
   unauthorizedStyle:getComputedStyle(document.querySelector('.gx')).getPropertyValue('--untrusted-csp-test'),
   buttonRadius:parseFloat(getComputedStyle(document.querySelector('.gx button')).borderRadius),
   fontFamily:getComputedStyle(document.querySelector('.gx')).fontFamily
  },'*'),100);
 });
})();
"""
func report(_ value: Any) {
 if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), let text = String(data:data,encoding:.utf8) { print(text); fflush(stdout) }
}
final class Handler: NSObject, WKURLSchemeHandler, WKScriptMessageHandler, WKNavigationDelegate {
 func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
  guard let url=urlSchemeTask.request.url else {return}
  report(["request":url.absoluteString])
  var data: Data
  let mime: String
  do {
   if url.path=="/" {data=fixture.data(using:.utf8)!;mime="text/html"}
   else if url.path=="/rasterize-fixture.js" {data=try Data(contentsOf:root.appendingPathComponent(".terax/pi-development/graphx-capture/rasterize-fixture.js"));mime="text/javascript"}
   else if url.path=="/fixture.js" {data=fixtureJS.data(using:.utf8)!;mime="text/javascript"}
   else if url.path.hasPrefix("/graphx/") {
    let name=String(url.path.dropFirst("/graphx/".count))
    guard ["index.html","engine.js","frame.js","not-allowed.js"].contains(name) else {throw NSError(domain:"fixture",code:404)}
    data = name=="not-allowed.js" ? "window.BAD_UNLISTED=true".data(using:.utf8)! : try Data(contentsOf:assets.appendingPathComponent(name));mime=name.hasSuffix(".js") ? "text/javascript":"text/html"
   } else {throw NSError(domain:"fixture",code:404)}
   if baseline && url.path=="/graphx/index.html" {
    let html=String(data:data,encoding:.utf8)!
    data=html.replacingOccurrences(of:" " + allowedScripts,with:"").data(using:.utf8)!
   }
   if baselineStyles && url.path=="/graphx/index.html" {
    data=String(data:data,encoding:.utf8)!.replacingOccurrences(of:"data-terax-graphx-base",with:"data-terax-graphx-base-disabled").data(using:.utf8)!
   }
   var headers=["Content-Type":mime]
   if mime=="text/html" {
    var policy=responseCSP
    // Tauri codegen html2::inject_nonce_token marks static style tags, then
    // manager::set_csp replaces each token and adds its nonce to the header.
    // With a nonce present, WebKit ignores unsafe-inline for style-src.
    if !rawCSP {
     let html=String(data:data,encoding:.utf8)!
     if html.contains("<style") {
      let nonce=UUID().uuidString
      data=html.replacingOccurrences(of:"<style",with:"<style nonce=\"\(nonce)\"").data(using:.utf8)!
      policy=policy.replacingOccurrences(of:"style-src ",with:"style-src 'nonce-\(nonce)' ")
     }
    }
    headers["Content-Security-Policy"]=policy
   }
   let response=HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",headerFields:headers)!
   urlSchemeTask.didReceive(response);urlSchemeTask.didReceive(data);urlSchemeTask.didFinish()
  } catch {urlSchemeTask.didFailWithError(error)}
 }
 func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
 func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
  if let body=message.body as? [String:Any], body["kind"] as? String=="snapshot", let png=body["png"] as? String, let data=Data(base64Encoded:String(png.dropFirst("data:image/png;base64,".count))) {
   let directory=root.appendingPathComponent(".terax/pi-development/graphx-webkit-runtime")
   try? FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
   let revision=body["revision"] as? Int ?? 0
   let target=body["target"] as? String ?? "frame"
   try? data.write(to:directory.appendingPathComponent("snapshot-\(target)-\(revision).png"))
   var summary=body;summary.removeValue(forKey:"png");report(summary)
  } else { report(message.body) }
  guard message.frameInfo.isMainFrame, let body=message.body as? [String:Any], body["kind"] as? String=="result" else {return}
  let passed=body["passed"] as? Bool==true
  DispatchQueue.main.async { exit(passed ? 0 : 1) }
 }
 func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { report(["navigationError":String(describing:error)])}
 func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { report(["provisionalError":String(describing:error)])}
}
// An offscreen WebView can coalesce JS timers for up to a minute. Drive
// only the fixture's polling from the host, leaving app timers untouched.
final class FixtureClock: NSObject, WKScriptMessageHandlerWithReply {
 func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
  guard message.frameInfo.isMainFrame, let ms = message.body as? Int, (1...1000).contains(ms) else {
   replyHandler(nil, "Invalid wait")
   return
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms)) { replyHandler(true, nil) }
 }
}

let app=NSApplication.shared
app.setActivationPolicy(.prohibited)
let handler=Handler()
let config=WKWebViewConfiguration()
// The fixture is never shown. Keep its debounce timers running while offscreen.
if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
config.websiteDataStore = .nonPersistent()
config.setURLSchemeHandler(handler,forURLScheme:"tauri")
if revisions { config.userContentController.addScriptMessageHandler(FixtureClock(), contentWorld: .page, name: "fixtureWait") }
config.userContentController.add(handler,name:"diagnostic")
config.userContentController.addUserScript(WKUserScript(source:diagnostics,injectionTime:.atDocumentStart,forMainFrameOnly:false))
let view=WKWebView(frame:NSRect(x:0,y:0,width:1000,height:800),configuration:config)
view.navigationDelegate=handler
let window=NSWindow(contentRect:NSRect(x:-20000,y:-20000,width:1000,height:800),styleMask:[.borderless],backing:.buffered,defer:false)
window.contentView=view
view.load(URLRequest(url:URL(string:"tauri://localhost/")!))
DispatchQueue.main.asyncAfter(deadline:.now()+(revisions ? 120 : 30)) {
 report(["deadline":true,"passed":false,"baseline":baseline])
 exit(1)
}
app.run()
