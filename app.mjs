export function seedOutlet(outlet,shop){
  const prefix=outlet.boardMenu?outlet.key+'-board-':'sample-'+shop+'-';
  return outlet.items.map(([name,category,price,,priceLabel],index)=>({
    id:prefix+index,shop,name,category,price,available:Number.isInteger(price),...(priceLabel?{priceLabel}:{})
  }));
}
export function createApp({page,seed,send,sessions,store,password,randomUUID,photo}) {
const shops=seed.map(({items,...details})=>details);
const photoNames=new Map();
const categoryPhotos=new Map();
const allowedPhotos=new Set(shops.map(shop=>shop.key).filter(Boolean));
for(const outlet of seed){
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
  for(const [version,key] of [[3,'pizza'],[4,'nescafe'],[5,'b1']]){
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
    const menu=visibleMenu.map(item=>({...item,photoKey:photoNames.get(shops[item.shop]?.key+'|'+item.name)||categoryPhotos.get(item.category)||shops[item.shop]?.key||'b1'}));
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
    const phone=String(body.phone??'').replace(/[ ()-]/g,'');
    if(phone&&!/^([+]91|91)?[0-9]{10}$/.test(phone))return fail('Enter a 10-digit phone number, optionally with +91.');
    const address=mode==='Delivery'?String(body.address??'').trim():'';
    if(mode==='Delivery'&&(!address||address.length>200))return fail('Enter a campus delivery location (up to 200 characters).');
    const packaging=mode==='Dine-in'?0:outlet.packagingFee??0;
    const delivery=mode==='Delivery'?outlet.deliveryFee:0;
    let cheese=0;
    const items=[];
    const ids=new Set();
    for(const line of body.lines){
      const item=state.menu.find(item=>item.id===line?.id&&item.shop===shop);
      if(!item?.available||!Number.isInteger(item.price)||ids.has(line.id)||!Number.isInteger(line.qty)||line.qty<1||line.qty>25) return fail('Check item availability and quantities.');
      if(line.price!==undefined&&line.price!==item.price)return fail('A price changed. Check the updated total and confirm again.',409);
      ids.add(line.id);
      const burstQty=line.burstQty??0;
      if(!Number.isInteger(burstQty)||burstQty<0||burstQty>line.qty||
         (burstQty&&(outlet.key!=='pizza'||!(item.category==='Pizza'||item.name.endsWith('Mini Pizza')))))return fail('Check the cheese burst quantity.');
      cheese+=10*burstQty;
      items.push({name:item.name,price:item.price,qty:line.qty,burstQty});

    }
    const status=user.role==='staff'?'Accepted':'Placed';
    const id=(state.orders[0]?.id||1000)+1;
    const order={id,shop,confirmationKey,customer:user.role==='staff'?'Walk-in':username,items,mode,phone,address,packaging,delivery,cheese,total:items.reduce((sum,item)=>sum+item.price*item.qty,packaging+delivery+cheese),status,history:[event(status)]};
    await save({...state,orders:[order,...state.orders]});
    return reply({id},201);
  }
  if(user.role!=='staff') return fail('Shopkeeper access required.',403);
  if(path==='/api/status'){
    const order=state.orders.find(order=>order.id===body.id&&order.shop===user.shop);
    if(!order) return fail('Order not found.',404);
    const next=stages[stages.indexOf(order.status)+1];
    if(!stages.includes(order.status)||(!(next&&body.status===next)&&!(order.status==='Placed'&&body.status==='Declined'))) return fail('This order has already changed.',409);
    const updated={...order,status:body.status,history:[...order.history,event(body.status)]};
    await save({...state,orders:state.orders.map(row=>row.id===order.id?updated:row)});
    return reply({ok:true});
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
