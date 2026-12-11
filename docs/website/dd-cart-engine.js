  /* DDCART-ENGINE-START (source: docs/website/dd-cart-engine.js; build-cart-engine.py copies it into
     shop-banner.html and home-finds.html, edit it here and rerun the script)
     Shared cart helper. Adds through GoDaddy's own Add to Cart button so GoDaddy's real cart and checkout do the work.
     quickAdd: computers, via GoDaddy's Quick View pop-up. hiddenAdd: phones (no Quick View there),
     loads the item's page out of sight, presses its Add to Cart, then removes it.
     Amazon-style stepper (Logan 2026-12-11): after Add to cart the button turns into  − / N in cart / +  .
     + and − change the quantity on GoDaddy's own cart line (cart drawer opened out of sight), capped at stock. */
  if(!W.ddCart){ W.ddCart=(function(){
    var D=W.document;
    var CSS=
      '.dd-buy{width:100%;margin:10px 0 4px}'+
      '.dd-add{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:50px;margin:0;padding:0 14px;border:0;border-radius:999px;'+
      'background:linear-gradient(180deg,#F6DC8C,#E2BE5A);color:#1B1405;font:700 17px/1.2 "Source Sans Pro","Source Sans 3",system-ui,sans-serif;cursor:pointer;'+
      'box-shadow:0 8px 22px -12px rgba(226,190,90,.9);transition:transform .15s,filter .15s;-webkit-tap-highlight-color:transparent}'+
      '.dd-add:hover{transform:translateY(-2px);filter:brightness(1.05)}.dd-add:focus-visible,.dd-step button:focus-visible{outline:3px solid #fff;outline-offset:2px}'+
      '.dd-add[disabled]{opacity:.75;cursor:wait}.dd-add[hidden]{display:none!important}'+
      '.dd-step{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:50px;border:2px solid #E2BE5A;border-radius:999px;background:#17130A;box-sizing:border-box;padding:3px;'+
      'font:700 17px/1.2 "Source Sans Pro","Source Sans 3",system-ui,sans-serif;color:#F6F1E4;-webkit-tap-highlight-color:transparent}'+
      '.dd-step[hidden]{display:none}'+
      '.dd-step button{flex:0 0 auto;width:42px;height:42px;border-radius:50%;border:0;background:linear-gradient(180deg,#F6DC8C,#E2BE5A);color:#1B1405;font:700 24px/1 system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}'+
      '.dd-step button.bin{font-size:19px}.dd-step button[disabled]{opacity:.35;cursor:default}'+
      '.dd-step output{flex:1 1 auto;text-align:center;white-space:nowrap}.dd-step.busy{opacity:.7}.dd-step.busy button{cursor:wait}'+
      '.dd-note{display:block;margin:6px 0 0;text-align:center;font:600 14px/1.3 "Source Sans Pro","Source Sans 3",system-ui,sans-serif;color:#D3C9B2;min-height:0}'+
      '.dd-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(20px);opacity:0;pointer-events:none;z-index:2147483000;background:#111;color:#F6F1E4;border:2px solid #E2BE5A;'+
      'border-radius:22px;padding:14px 22px;font:600 18px/1.3 "Source Sans Pro",system-ui,sans-serif;box-shadow:0 14px 40px -14px #000;transition:.3s;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;justify-content:center;max-width:92vw;text-align:center}'+
      '.dd-toast.on{opacity:1;pointer-events:auto;transform:translateX(-50%) translateY(0)}.dd-toast a{color:#E2BE5A;font-weight:700;text-decoration:underline;cursor:pointer}'+
      '[data-ux="GridCell"]:has(> [productid]){display:flex!important;flex-direction:column}[productid]{display:flex!important;flex-direction:column;flex:1 1 auto}[productid]>.dd-buy{margin-top:auto!important}[productid]>a{margin-bottom:10px}'+
      '[data-ux="CommerceCardPictureContainer"],[data-ux="CommerceCardPictureContainer"] img{border-radius:14px!important;overflow:hidden}'+
      'html.dd-quiet [data-ux="Drawer"]{visibility:hidden!important;opacity:0!important}'+
      '@media (max-width:480px){.dd-step output{font-size:15px}.dd-step button{width:38px;height:38px}}'+
      '@media (prefers-reduced-motion:reduce){.dd-add,.dd-toast{transition:none}}';
    function addCss(doc){if(doc.__ddCss)return;doc.__ddCss=1;var s=doc.createElement('style');s.textContent=CSS;doc.head.appendChild(s)}
    addCss(D);
    function wait(test,ms){return new Promise(function(res){var t0=Date.now();(function loop(){var v;try{v=test()}catch(e){}if(v||Date.now()-t0>ms)return res(v);setTimeout(loop,150)})()})}
    function pause(ms){return new Promise(function(r){setTimeout(r,ms)})}
    function visible(e){return !!(e&&e.getClientRects().length)}
    function fire(x){['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(t){x.dispatchEvent(new W.MouseEvent(t,{bubbles:true,cancelable:true,view:W}))})}
    function icon(doc){doc=doc||D;return [].filter.call(doc.querySelectorAll('[data-aid="CART_ICON_RENDER"]'),function(e){return e.getBoundingClientRect().width>0})[0]||doc.querySelector('[data-aid="CART_ICON_RENDER"]')}
    function count(doc){doc=doc||D;var k=[].filter.call(doc.querySelectorAll('[data-aid="CART_ICON_COUNT"]'),function(e){return e.getClientRects().length})[0]||doc.querySelector('[data-aid="CART_ICON_COUNT"]');var c=k?k:icon(doc);var n=c&&parseInt(((k?k:c.parentElement).textContent||'').replace(/\D/g,''),10);return isNaN(n)?0:n}
    function setInput(q,n){var set=Object.getOwnPropertyDescriptor(q.ownerDocument.defaultView.HTMLInputElement.prototype,'value').set;q.focus();set.call(q,String(n));q.dispatchEvent(new q.ownerDocument.defaultView.Event('input',{bubbles:true}));q.dispatchEvent(new q.ownerDocument.defaultView.Event('change',{bubbles:true}));q.blur()}
    var stockCache={};
    function stock(url){var slug=String(url||'').split('?')[0].split('/').pop();if(!slug)return Promise.resolve(null);if(!stockCache[slug])stockCache[slug]=fetch('https://43d79e61-c47e-4a6e-9565-6374b4fc146d.mysimplestore.com/api/v2/products/'+encodeURIComponent(slug)).then(function(r){return r.json()}).then(function(p){return p&&p.track_inventory&&!p.has_variants?(+p.total_on_hand||0):null}).catch(function(){return null});return stockCache[slug]}
    function openCart(){var c=icon();c=c&&(c.closest('a,button,[role=button]')||c);if(c)c.click();else W.location.href='/shop'}
    var toast;
    function say(msg){
      if(!toast){toast=D.createElement('div');toast.className='dd-toast';toast.setAttribute('role','status');D.body.appendChild(toast)}
      toast.innerHTML=msg;toast.classList.add('on');clearTimeout(toast._t);toast._t=setTimeout(function(){toast.classList.remove('on')},8000);
      var v=toast.querySelector('[data-cart]');if(v)v.onclick=function(){toast.classList.remove('on');openCart()};
    }
    function choices(doc){return [].slice.call(doc.querySelectorAll('select')).filter(function(s){return visible(s)&&!/quantity/i.test((s.getAttribute('data-aid')||'')+(s.name||''))}).length>0}
    function closeModal(){
      var b=D.querySelector('button[data-aid="ADD_TO_CART"]');var mb=b&&b.closest('[data-ux="ModalBody"]');
      var x=mb&&[].filter.call(mb.querySelectorAll('svg[data-ux="Icon"]'),function(s){return !s.closest('a')})[0];
      if(x)fire(x);else D.dispatchEvent(new W.KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true}));
    }
    /* One cart job at a time, so two quick taps never fight over GoDaddy's cart. */
    var queue=Promise.resolve();
    function serial(fn){var p=queue.then(fn,fn);queue=p.catch(function(){});return p}
    async function quickAdd(qv){ // returns 'ok' | 'fail' | 'choices'
      var before=count();
      (qv.querySelector('p')||qv).click();
      var b=await wait(function(){var x=D.querySelector('button[data-aid="ADD_TO_CART"]');return visible(x)?x:null},7000);
      if(!b)return 'fail';
      if(choices(D))return 'choices';
      if(!/added/i.test(b.textContent))b.click();
      var ok=await wait(function(){var x=D.querySelector('button[data-aid="ADD_TO_CART"]');return count()>before||(x&&/added/i.test(x.textContent))},8000);
      await pause(600);
      if(visible(D.querySelector('button[data-aid="ADD_TO_CART"]')))closeModal();
      return ok?'ok':'fail';
    }
    async function hiddenAdd(url){
      var f=D.createElement('iframe');f.setAttribute('aria-hidden','true');f.tabIndex=-1;
      f.style.cssText='position:fixed;left:-3000px;top:0;width:1100px;height:900px;border:0;opacity:0;pointer-events:none';
      f.src=url;D.body.appendChild(f);
      try{
        var b=await wait(function(){var x=f.contentDocument.querySelector('button[data-aid="ADD_TO_CART"]');return x&&!x.disabled&&visible(x)?x:null},25000);
        if(!b)return 'fail';
        var fd=f.contentDocument; if(choices(fd))return 'choices';
        var before=count(fd);
        b.click();
        var ok=await wait(function(){var x=fd.querySelector('button[data-aid="ADD_TO_CART"]');return count(fd)>before||(x&&/added/i.test(x.textContent))},10000);
        if(ok){ var n=count(fd);var c=icon();if(c&&n){[].forEach.call(c.parentElement.querySelectorAll('*'),function(e){if(e.children.length===0&&/^\d+$/.test(e.textContent.trim()))e.textContent=n})} }
        return ok?'ok':'fail';
      }finally{setTimeout(function(){f.remove()},1500)}
    }
    function norm(s){return String(s||'').replace(/\s+/g,' ').trim().toLowerCase()}
    function drawerOpen(){var d=D.querySelector('[data-aid="cart-drawer"]');if(!d||!visible(d))return false;var r=d.getBoundingClientRect();return r.left<W.innerWidth-40&&r.right>40}
    /* Opens GoDaddy's cart drawer out of sight (it reloads the cart when it opens), runs job(line), closes it again. */
    async function withLine(name,job){
      var html=D.documentElement,sy=W.scrollY,opened=false;
      function find(){return [].filter.call(D.querySelectorAll('[data-aid="cart-line-item"]'),function(l){var t=l.querySelector('label[title]');return t&&norm(t.getAttribute('title'))===norm(name)})[0]}
      function closeIt(){var x=D.querySelector('svg[data-ux="DrawerPanelCloseIcon"]');if(x)fire(x)}
      async function openQuiet(){html.classList.add('dd-quiet');if(drawerOpen()){closeIt();await pause(700)}openCart();opened=true;await wait(function(){return D.querySelector('[data-aid="cart-line-item"]')&&drawerOpen()},6000);await pause(400)}
      try{
        var li=drawerOpen()?find():null;
        if(!li){await openQuiet();li=await wait(find,2500)}
        return await job(li||null);
      }finally{
        if(opened){closeIt();await pause(600)}
        html.classList.remove('dd-quiet');if(opened)W.scrollTo(0,sy);
      }
    }
    function inCart(name){return serial(function(){return withLine(name,async function(li){var q=li&&li.querySelector('input[aria-label^="Quantity"]');return q?(parseInt(q.value,10)||0):0})})}
    function setCart(name,n){ // returns the new quantity in the cart, or -1 when the line couldn't be found
      return serial(function(){return withLine(name,async function(li){
        if(!li)return -1;
        var before=count();
        if(n<=0){var rm=li.querySelector('svg[aria-label^="Remove"]');if(!rm)return -1;fire(rm);await wait(function(){return !li.isConnected||count()!==before},7000);return li.isConnected?-1:0}
        var q=li.querySelector('input[aria-label^="Quantity"]');if(!q)return -1;
        setInput(q,n);
        await wait(function(){return count()!==before},7000);await pause(300);
        var now=li.isConnected&&li.querySelector('input[aria-label^="Quantity"]');return now?(parseInt(now.value,10)||n):n;
      })});
    }
    /* Turns a plain .dd-add button into Add to cart + the Amazon-style stepper. */
    function wire(btn,url,name,qvFn){
      if(btn.__ddWired)return;btn.__ddWired=1;
      var doc=btn.ownerDocument;addCss(doc);
      var box=doc.createElement('div');box.className='dd-buy';btn.parentNode.insertBefore(box,btn);box.appendChild(btn);
      var step=doc.createElement('div');step.className='dd-step';step.hidden=true;step.setAttribute('role','group');step.setAttribute('aria-label','How many of '+name+' in your cart');
      step.innerHTML='<button type="button" class="less"></button><output aria-live="polite"></output><button type="button" class="more" aria-label="Add one more">+</button>';
      var note=doc.createElement('small');note.className='dd-note';note.setAttribute('aria-live','polite');
      box.appendChild(step);box.appendChild(note);
      var less=step.querySelector('.less'),more=step.querySelector('.more'),out=step.querySelector('output');
      var qty=0,max=null,busy=false;
      stock(url).then(function(m){max=m;show()});
      function show(){
        btn.hidden=qty>0;step.hidden=qty<1;step.classList.toggle('busy',busy);
        if(qty>0){
          out.textContent=qty+' in cart';
          less.textContent=qty===1?'🗑':'−';less.className='less'+(qty===1?' bin':'');less.setAttribute('aria-label',qty===1?'Take it out of your cart':'One less');
          more.disabled=busy||(max!=null&&qty>=max);less.disabled=busy;
          note.textContent=max!=null&&qty>=max?(max===1?'Only 1 available':'That’s all '+max+' we have'):'';
        }else note.textContent='';
      }
      async function add(){
        if(busy)return;busy=true;btn.disabled=true;btn.textContent='Adding…';
        var r='fail',qv=qvFn&&qvFn();
        try{r=await serial(function(){return qv&&visible(qv)?quickAdd(qv):hiddenAdd(url)})}catch(e){if(W.console)W.console.warn('dd-add',e)}
        btn.disabled=false;btn.textContent='🛒 Add to cart';busy=false;
        if(r==='ok'){
          qty=1;show();say('Added to your cart! <a data-cart>View cart &amp; check out</a>');
          try{var real=await inCart(name);if(real>0){qty=real;show()}}catch(e){}
        }else if(r==='choices'){if(!qv)W.location.href=url;else say('Pick your choice, then tap Add to Cart.')}
        else W.location.href=url;
      }
      async function change(d){
        if(busy)return;var want=qty+d;if(max!=null&&want>max)return show();
        busy=true;show();out.textContent=want>0?want+' in cart':'Taking out…';
        var got=-1;try{got=await setCart(name,want)}catch(e){}
        busy=false;
        if(got<0){ if(d>0){qty=0;show();return add()} qty=Math.max(0,want);show();return }
        qty=got;show();
        if(d>0)say(qty+' in your cart! <a data-cart>View cart &amp; check out</a>');
        else if(qty===0){say('Taken out of your cart.');btn.focus()}
      }
      btn.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();add()});
      less.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();change(-1)});
      more.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();change(1)});
      show();
    }
    return {say:say,quickAdd:quickAdd,hiddenAdd:hiddenAdd,stock:stock,inCart:inCart,setCart:setCart,wire:wire};
  })(); }
  /* DDCART-ENGINE-END */
