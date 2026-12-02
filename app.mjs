export function seedOutlet(outlet,shop){
  const prefix=outlet.boardMenu?outlet.key+'-board-':'sample-'+shop+'-';
  return outlet.items.map(([name,category,price,,priceLabel],index)=>({
    id:prefix+index,shop,name,category,price,available:Number.isInteger(price),...(priceLabel?{priceLabel}:{})
  }));
}
// Provisional classroom baselines, in minutes per serving.
export function prepMinutes({category, name}){
  if (/extra/i.test(category)) return 0;
  if (category === 'Combos' || category === 'Light Food') {
    if (/pizza/i.test(name)) return 25;
    if (/sandwich/i.test(name)) return 15;
  }
  if (/sandwich/i.test(category)) return 15;
  if (/pizza/i.test(category)) return 25;
  if (/ice cream/i.test(category)) return 3;
  if (/shake|blended/i.test(category)) return 7;
  if (/tea|coffee|cappuccino|brewed|beverage|drink/i.test(category) || /^(chai|coffee)$/i.test(name)) return 5;
  if (/maggi|noodle/i.test(category)) return 10;
  if (/wrap|roll|egg|rice|paratha|garlic bread/i.test(category)) return 12;
  if (/pasta|burger|sabji/i.test(category)) return 15;
  return 8;
}
const istDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const istClock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function cafeSummary(orders,day){
  const summary={orders:0,items:new Map(),slots:new Map(),accept:[],kitchen:[]};
  for(const order of orders){
    const history=order.history||[];
    const start=Date.parse(history[0]?.time);
    if(!Number.isFinite(start)||(day&&istDate.format(start)!==day))continue;
    summary.orders++;
    const [hour,minute]=istClock.format(start).split(':').map(Number);
    const slot=hour*60+(minute<30?0:30);
    summary.slots.set(slot,(summary.slots.get(slot)||0)+1);
    if(order.status==='Declined')continue;
    const timeOf=status=>Date.parse(history.find(event=>event.status===status)?.time);
    const accepted=timeOf('Accepted'),ready=timeOf('Ready'),placed=timeOf('Placed');
    if(accepted>=placed)summary.accept.push((accepted-placed)/60000);
    if(ready>=accepted)summary.kitchen.push((ready-accepted)/60000);
    if(Number.isFinite(ready))for(const item of order.items){
      summary.items.set(item.name,(summary.items.get(item.name)||0)+item.qty);
    }
  }
  return summary;
}

export function createApp({page,seed,send,sessions,store,password,randomUUID,photo,geminiKey,geminiModel="gemini-2.5-flash"}) {
const shops=seed.map(({items,...details})=>details);
const photoNames=new Map();
const categoryPhotos=new Map();
const allowedPhotos=new Set(shops.map(shop=>shop.key).filter(Boolean));
for(const outlet of seed){
  if(outlet.coverPhoto)allowedPhotos.add(outlet.coverPhoto);
  for(const [name,category,,key] of outlet.items){
    if(!key)continue;
    photoNames.set(outlet.key+'|'+name,key);
    if(!categoryPhotos.has(category))categoryPhotos.set(category,key);
    allowedPhotos.add(key);
  }
}
const accounts={
  student:{role:'student',name:'Demo Student'},
  snack:{role:'staff',shop:0,name:'Snack Counter staff'},
  noodle:{role:'staff',shop:1,name:'Noodle Box staff'}
};
for (const [shop, outlet] of shops.entries()) {
  if (outlet.key && !outlet.comingSoon) accounts[outlet.key]={role:'staff',shop,name:outlet.name+' staff'};
}
const stages=['Placed','Accepted','Preparing','Ready','Picked up'];
const event=status=>({status,time:new Date().toISOString()});
return async function route(req,res) {
  const path=new URL(req.url,'http://localhost').pathname;
  const reply=(data,status=200)=>send(res,status,data);
  const fail=(error,status=400)=>reply({error},status);
  if(path==='/'&&req.method==='GET'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(page);
    return;
  }
  if(req.method==='GET' && path.startsWith('/photo/')){
    const key=path.slice(7);
    if(!allowedPhotos.has(key))return fail('Photo not found.',404);
    res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=86400'});
    res.end(photo(key));
    return;
  }
  let body={};
  if(req.method==='POST') {
    let raw='';
    for await(const chunk of req) {
      raw+=chunk;
      if(raw.length>64000) return fail('Request is too large.',413);
    }
    try { body=JSON.parse(raw); } catch { return fail('Invalid request.'); }
    if(!body||typeof body!=='object') return fail('Invalid request.');
  }
  if(path==='/api/login'&&req.method==='POST'){
    if(!Object.hasOwn(accounts,body.username)||body.password!==password) return fail('Check your username and password.',401);
    const token=randomUUID();
    await sessions.set(token,body.username);
    return reply({token});
  }
  const username=await sessions.get(req.headers.authorization?.replace(/^Bearer /,''));
  if(!username) return fail('Please sign in.',401);
  const user=accounts[username];
  const {value:stored,save}=await store.load();
  const state={...stored};
  if (!stored.catalogVersion) {
    const additions=seed.flatMap((outlet,shop)=> {
      if(outlet.archived || stored.menu.some(item=>item.shop===shop)) return [];
      return seedOutlet(outlet,shop);
    });
    state.menu=[...stored.menu,...additions];
    state.catalogVersion=2;
  }
  for(const [version,key] of [[3,'pizza'],[4,'nescafe'],[5,'b1'],[6,'bae']]){
    if(state.catalogVersion>=version)continue;
    const shop=seed.findIndex(outlet=>outlet.key===key);
    const samplePrefix='sample-'+shop+'-';
    const retained=state.menu.filter(item=>item.shop!==shop || !item.id.startsWith(samplePrefix));
    const ids=new Set(retained.map(item=>item.id));
    state.menu=[...retained,...seedOutlet(seed[shop],shop).filter(item=>!ids.has(item.id))];
    state.catalogVersion=version;
  }
  // Keep the historical board IDs stable when entries become checkout options.
  const retired=['pizza-board-4','pizza-board-73','pizza-board-74','nescafe-board-134','nescafe-board-135'];
  state.menu=state.menu.filter(item=>!retired.includes(item.id));
  if(path==='/api/data'&&req.method==='GET') {
    const orders=state.orders.filter(order=>user.role==='staff'?order.shop===user.shop:order.customer===username);
    const visibleMenu=user.role==='staff'?state.menu.filter(item=>item.shop===user.shop):state.menu;
    const menu=visibleMenu.map(item=>({...item,prepMinutes:prepMinutes(item),photoKey:photoNames.get(shops[item.shop]?.key+'|'+item.name)||categoryPhotos.get(item.category)||shops[item.shop]?.key||'b1'}));
    const visibleOrders=user.role==='staff'?orders:orders.map(({phone,address,...order})=>order);
    return reply({user,shops,orders:visibleOrders,menu,stages});
  }
  if(req.method!=='POST') return fail('Page not found.',404);
  if(path==='/api/logout') {
    await sessions.delete(req.headers.authorization?.replace(/^Bearer /,''));
    return reply({ok:true});
  }
  if(path==='/api/order'){
    const shop=user.role==='staff'?user.shop:body.shop;
    if(!Number.isInteger(shop)||!shops[shop]||shops[shop].comingSoon||shops[shop].archived||!Array.isArray(body.lines)||!body.lines.length||body.lines.length>100) return fail('Choose a shop and add items.');
    const confirmationKey=body.confirmationKey;
    if(confirmationKey!==undefined){
      if(typeof confirmationKey!=='string'||confirmationKey.length>80||!confirmationKey.length)return fail('Invalid order reference.');
      const prior=state.orders.find(order=>order.customer===(user.role==='staff'?'Walk-in':username)&&order.shop===shop&&order.confirmationKey===confirmationKey);
      if(prior)return reply({id:prior.id});
    }
    const outlet=shops[shop];
    const mode=body.mode??(user.role==='staff'?'Dine-in':'Pickup');
    if(!['Dine-in','Pickup','Delivery'].includes(mode)||mode==='Delivery'&&!outlet.deliveryFee)return fail('Choose an available order type.');
    const phone=String(typeof body.phone==='string'?body.phone:'').replace(/[ ()-]/g,'');
    if(!/^(?:[+]?91)?[6-9][0-9]{9}$/.test(phone))return fail('Enter a valid Indian mobile number to place the order.');
    const address=mode==='Delivery'?String(body.address??'').trim():'';
    if(mode==='Delivery'&&(!address||address.length>200))return fail('Enter a campus delivery location (up to 200 characters).');
    const packaging=mode==='Dine-in'?0:outlet.packagingFee??0;
    const delivery=mode==='Delivery'?outlet.deliveryFee:0;
    let cheese=0;
    const items=[];
    const ids=new Set();
    for(const line of body.lines){
      const item=state.menu.find(item=>item.id===line?.id&&item.shop===shop);
      if(!item?.available||!Number.isInteger(item.price)||ids.has(line.id)||!Number.isInteger(line.qty)||line.qty<1||line.qty>5) return fail('Choose an available item and a quantity from 1 to 5 per product.');
      if(line.price!==undefined&&line.price!==item.price)return fail('A price changed. Check the updated total and confirm again.',409);
      ids.add(line.id);
      const burstQty=line.burstQty??0;
      if(!Number.isInteger(burstQty)||burstQty<0||burstQty>line.qty||
         (burstQty&&(outlet.key!=='pizza'||!(item.category==='Pizza'||item.name.endsWith('Mini Pizza')))))return fail('Check the cheese burst quantity.');
      cheese+=10*burstQty;
      items.push({prepMinutes:prepMinutes(item),name:item.name,price:item.price,qty:line.qty,burstQty});

    }
    const status=user.role==='staff'?'Accepted':'Placed';
    const id=(state.orders[0]?.id||1000)+1;
    const estimatedMinutes=Math.max(1,...items.map(i=>i.prepMinutes ? i.prepMinutes+2*(i.qty-1) : 0));
    const order={id,shop,estimatedMinutes,confirmationKey,customer:user.role==='staff'?'Walk-in':username,items,mode,phone,address,packaging,delivery,cheese,total:items.reduce((sum,item)=>sum+item.price*item.qty,packaging+delivery+cheese),status,history:[event(status)]};
    await save({...state,orders:[order,...state.orders]});
    return reply({id},201);
  }
  if(user.role!=='staff') return fail('Shopkeeper access required.',403);
  if(path==='/api/shift-summary'){
    if(typeof body.day!=='string'||(body.day!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(body.day)))return fail('Choose a date or All dates.');
    if(!geminiKey)return fail('Gemini is waiting for the project owner to configure GEMINI_API_KEY.',503);
    const orders=state.orders.filter(o=>o.shop===user.shop);
    const summary=cafeSummary(orders,body.day);
    if(!summary.orders)return fail('There are no recorded orders for this period.');
    const timing=values=>{
      values.sort((a,b)=>a-b);
      const middle=Math.floor(values.length/2);
      return {observations:values.length,medianMinutes:values.length?Number(((values[middle]+values[(values.length-1)>>1])/2).toFixed(1)):null};
    };
    const boardNames=new Set(seed[user.shop].items.map(i=>i[0]));
    const facts={period:body.day||'all dates',orders:summary.orders,acceptance:timing(summary.accept),kitchen:timing(summary.kitchen),
      halfHourArrivalsIST:[...summary.slots].sort((a,b)=>a[0]-b[0]).map(([t,count])=>({hour:Math.floor(t/60),minute:t%60,count})),
      topReadyItems:[...summary.items].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,5).map(([name,units])=>({dish:boardNames.has(name)?name:'Custom menu item',units}))};
    const signature=JSON.stringify(facts);
    const previous=state.shiftAI?.[user.shop];
    if(previous?.signature===signature&&previous.text)return reply({summary:previous.text});
    const now=Date.now();
    if(now-(previous?.started||0)<30000)return fail('Please wait 30 seconds before requesting another summary.',429);
    const started=now;
    await save({...state,shiftAI:{...state.shiftAI,[user.shop]:{started}}});
    let output;
    try{
      const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(geminiModel)+':generateContent',{
        method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':geminiKey},signal:AbortSignal.timeout(20000),
        body:JSON.stringify({systemInstruction:{parts:[{text:'Write a concise campus café manager briefing in plain text. Give one observation, one suggested action and one evidence limitation. Use only the supplied aggregates. Times are minutes. Ready items count units. Never infer sales, ingredients, staffing problems or trends without evidence. Mention small samples. Use at most 90 words.'}]},
          contents:[{role:'user',parts:[{text:signature}]}]})
      });
      if(!response.ok)return fail(response.status===429?'Gemini quota is busy or exhausted. Try later.':'Gemini could not generate the summary. Check the server key and model settings.',503);
      const result=await response.json();
      output=result.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join('').trim();
      if(!output)return fail('Gemini returned no summary. Try again later.',503);
    }catch{return fail('Gemini is temporarily unavailable. The dashboard metrics are still available.',503);}
    // Re-read after the network call so saving a briefing never overwrites incoming orders.
    for(let attempt=0;attempt<3;attempt++){
      const latest=await store.load();
      if(latest.value.shiftAI?.[user.shop]?.started!==started)break;
      try{await latest.save({...latest.value,shiftAI:{...latest.value.shiftAI,[user.shop]:{started,signature,text:output}}});break;}
      catch(error){if(error.status!==409)throw error;}
    }
    return reply({summary:output});
  }
  if(path==='/api/status'){
    const order=state.orders.find(order=>order.id===body.id&&order.shop===user.shop);
    if(!order) return fail('Order not found.',404);
    const next=stages[stages.indexOf(order.status)+1];
    if(!stages.includes(order.status)||(!(next&&body.status===next)&&!(order.status==='Placed'&&body.status==='Declined'))) return fail('This order has already changed.',409);
    const updated={...order,status:body.status,history:[...order.history,event(body.status)]};
    await save({...state,orders:state.orders.map(row=>row.id===order.id?updated:row)});
    return reply({ok:true,order:updated});
  }
  if(path==='/api/menu'){
    const name=String(body.name??'').trim();
    const category=String(body.category??'').trim();
    if(!name||name.length>80||!category||category.length>40||!Number.isInteger(body.price)||body.price<1||body.price>10000) return fail('Enter a name, category and whole-rupee price.');
    const item={id:body.id??randomUUID(),name,category,price:body.price,available:body.available!==false,shop:user.shop};
    if(body.id!=null&&!state.menu.some(row=>row.id===body.id&&row.shop===user.shop)) return fail('Item not found.',404);
    await save({...state,menu:body.id==null?[...state.menu,item]:state.menu.map(row=>row.id===item.id?item:row)});
    return reply({ok:true});
  }
  return fail('Page not found.',404);
}
}
