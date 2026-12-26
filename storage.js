(() => {
  "use strict";

  const storeName = "snapshots";
  const legacyKeys = {
    gastos: "gastos_app_v1",
    settings: "gastos_settings_v1",
    methods: "gastos_methods_v1",
    rates: "gastos_rates_cache_v1",
    eventos: "eventos_v1",
    ingresos: "ingresos_v1",
    fechasImp: "fechas_importantes_v1",
    rentabilidad: "rentabilidad_v1"
  };
  const sections = Object.keys(legacyKeys);
  const updateSignal = "gastos2_revision";
  const photoLimit = 12;
  const photoMaxSide = 1280;
  const photoMaxBytes = 300 * 1024;
  const photoMaxZoom = 4;
  const photoPrefix = "data:image/jpeg;base64,";
  const listeners = new Set();
  let databasePromise, readyPromise, channel;

  function defaults(){
    return {
      gastos: [],
      settings: {defaultRateType:"venta", alwaysVentaDefault:true},
      methods: ["Efectivo","MercadoPago","Tarjeta","Transferencia","Brubank","Ualá","AstroPay"],
      rates: {},
      eventos: [],
      ingresos: [],
      fechasImp: [],
      rentabilidad: []
    };
  }

  function invalid(field){
    throw new Error(`La copia contiene datos inválidos en «${field}».`);
  }
  function object(value){
    return value!==null && typeof value==="object" && Object.getPrototypeOf(value)===Object.prototype;
  }
  function check(condition,field){
    if(!condition) invalid(field);
  }
  function text(value){
    return typeof value==="string";
  }
  function nonempty(value){
    return text(value) && !!value.trim();
  }
  function date(value){
    return text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  }
  function timestamp(value){
    return text(value) && Number.isFinite(Date.parse(value));
  }
  function currency(value){
    return value==="ARS" || value==="USD";
  }
  function rateType(value){
    return value==="venta" || value==="compra" || value==="manual";
  }
  function amount(value){
    return Number.isFinite(value) && value>=0;
  }
  function positive(value){
    return amount(value) && value>0;
  }
  function signedMoney(value){
    if(!Number.isFinite(value)) return false;
    const cents=Math.round(value*100);
    return Number.isSafeInteger(cents)&&cents/100===value;
  }
  function availableMoney(value){
    const field="dinero disponible";
    check(object(value)&&Object.keys(value).length===2,field);
    for(const currency of ["ARS","USD"]){
      check(Object.hasOwn(value,currency),field);
      const entry=value[currency];
      if(entry===null) continue;
      check(object(entry)&&Object.keys(entry).length===3&&date(entry.date)&&entry.date>="0001-01-01"
        &&signedMoney(entry.amount)&&signedMoney(entry.recorded),`${field} en ${currency}`);
    }
    return value;
  }
  function withAvailableMoney(data){
    return Object.hasOwn(data,"availableMoney") ? data : {...data,availableMoney:{ARS:null,USD:null}};
  }
  function optional(value,validate){
    return value==null || validate(value);
  }
  function identifier(value){
    return text(value) && /^[\w.-]+$/.test(value);
  }
  function record(value,field){
    check(object(value) && identifier(value.id),field);
    check(optional(value.createdAt,timestamp) && optional(value.updatedAt,timestamp),field);
  }

  function records(entries,field,convert){
    check(Array.isArray(entries),field);
    const ids = new Set();
    return entries.map((entry,index) => {
      const itemField = `${field} ${index+1}`;
      record(entry,itemField);
      check(!ids.has(entry.id),itemField);
      ids.add(entry.id);
      return convert(entry,itemField);
    });
  }

  function quote(value,field,legacy=false){
    if(value==null) return value;
    check(object(value),field);
    if(legacy && value.tipo && value.valor && value.usado_tipo===undefined){
      value = {...value, usado_tipo:value.tipo, usado_valor:value.valor};
    }
    check(rateType(value.usado_tipo) && positive(value.usado_valor)
      && optional(value.blue_compra,positive) && optional(value.blue_venta,positive)
      && optional(value.fechaActualizacion,timestamp) && optional(value.fuente,text),field);
    return value;
  }

  function event(value,field){
    check(date(value.date) && nonempty(value.description),field);
    check(optional(value.time,time => time==="" || text(time) && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)),field);
    check(optional(value.subType,text) && optional(value.note,text),field);
    return value;
  }

  function financialRecord(value,field,legacy=false){
    check(date(value.date) && currency(value.currency) && positive(value.amount),field);
    check(optional(value.ars,amount) && optional(value.usd,amount),field);
    check(optional(value.rateType,rateType),field);
    return value.frozen===undefined ? value : {...value, frozen:quote(value.frozen,field,legacy)};
  }

  function quantity(value){
    return Number.isSafeInteger(value) && value>0;
  }

  // Una foto movida o acercada se exporta como {jpeg, encuadre}. Las demás, solo como JPEG.
  function framing(value,field){
    const ratio = number => Number.isFinite(number) && number>=0 && number<=1;
    check(value && Object.keys(value).length===3 && ratio(value.x) && ratio(value.y)
      && Number.isFinite(value.zoom) && value.zoom>=1 && value.zoom<=photoMaxZoom,field);
  }
  function checkPhoto(photo,field){
    if(text(photo)) return checkPhotoUrl(photo,field);
    check(photo && Object.keys(photo).length===2,field);
    framing(photo.encuadre,field);
    checkPhotoUrl(photo.jpeg,field);
  }

  // El respaldo lleva JPEG incrustados. Nunca se descarga una URL de la copia.
  function checkPhotoUrl(url,field){
    check(text(url) && url.startsWith(photoPrefix)
      && url.length<=photoPrefix.length+4*Math.ceil(photoMaxBytes/3),field);
    const encoded = url.slice(photoPrefix.length);
    let bytes;
    try{ bytes = atob(encoded); }catch{ invalid(field); }
    check(btoa(bytes)===encoded,field);
    checkJpeg(bytes,field);
  }

  function checkJpeg(bytes,field){
    check(bytes.length<=photoMaxBytes && bytes.startsWith("\xff\xd8") && bytes.endsWith("\xff\xd9"),field);
    // Leemos las dimensiones del primer cuadro antes de que el navegador lo decodifique.
    const word = i => bytes.charCodeAt(i)*256 + bytes.charCodeAt(i+1);
    let frame = false;
    for(let i=2;i+4<bytes.length;){
      check(bytes.charCodeAt(i)===255,field);
      const marker = bytes.charCodeAt(i+1);
      const length = word(i+2);
      check(length>=2 && i+2+length<=bytes.length-2,field);
      if(marker===0xc0 || marker===0xc1 || marker===0xc2){
        const height = word(i+5), width = word(i+7);
        check(length>=11 && width>0 && width<=photoMaxSide && height>0 && height<=photoMaxSide,field);
        frame = true;
      }
      if(marker===0xda && frame && i+2+length<bytes.length-2) return;
      i += 2+length;
    }
    invalid(field);
  }

  function localPhoto(photo){
    const url = photo.jpeg ?? photo;
    const bytes = atob(url.slice(photoPrefix.length));
    const buffer = new Uint8Array(bytes.length);
    for(let i=0;i<bytes.length;i++) buffer[i] = bytes.charCodeAt(i);
    const local = {id:crypto.randomUUID(),blob:new Blob([buffer],{type:"image/jpeg"})};
    if(photo.encuadre) local.encuadre = photo.encuadre;
    return local;
  }

  async function exportPhoto(photo,field){
    if(text(photo) || photo?.jpeg!==undefined){
      checkPhoto(photo,field);
      return photo;
    }
    check(photo?.blob instanceof Blob && photo.blob.type==="image/jpeg" && photo.blob.size<=photoMaxBytes,field);
    const bytes = new Uint8Array(await photo.blob.arrayBuffer());
    let binary = "";
    for(let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    checkJpeg(binary,field);
    const jpeg = photoPrefix+btoa(binary);
    if(!photo.encuadre) return jpeg;
    framing(photo.encuadre,field);
    return {jpeg,encuadre:photo.encuadre};
  }

  async function exportPhotos(backup){
    if(!backup.rentabilidad) return backup;
    const rentabilidad = [];
    for(const lot of backup.rentabilidad){
      const item = {...lot};
      if(Object.hasOwn(lot,"fotos")){
        const field = "fotos del producto";
        check(Array.isArray(lot.fotos) && lot.fotos.length<=photoLimit,field);
        item.fotos = [];
        for(const photo of lot.fotos) item.fotos.push(await exportPhoto(photo,field));
      }
      if(lot.fotosColor){
        item.fotosColor = [];
        for(const entry of lot.fotosColor){
          item.fotosColor.push({...entry,foto:await exportPhoto(entry.foto,"foto del color")});
        }
      }
      if(lot.ventas){
        item.ventas = [];
        for(const sale of lot.ventas){
          item.ventas.push(sale.foto===undefined ? sale
            : {...sale,foto:await exportPhoto(sale.foto,"foto de la venta")});
        }
      }
      rentabilidad.push(item);
    }
    return {...backup,rentabilidad};
  }

  function sale(value,field,legacy,required){
    if(required){
      check(date(value.fechaVenta) && positive(value.precioVenta) && currency(value.precioVentaCurrency),field);
    }
    check(optional(value.fechaVenta,date) && optional(value.precioVenta,positive)
      && optional(value.precioVentaCurrency,currency)
      && optional(value.precioVentaArs,amount) && optional(value.precioVentaUsd,amount)
      && optional(value.gananciaNetaArs,Number.isFinite) && optional(value.margenPct,Number.isFinite),field);
    return value.precioVentaFrozen===undefined ? value : {
      ...value, precioVentaFrozen:quote(value.precioVentaFrozen,field,legacy)
    };
  }

  function variants(value,field,units){
    check(Array.isArray(value),field);
    const seen = new Set();
    let total = 0;
    for(const entry of value){
      check(object(entry) && text(entry.color) && text(entry.talle)
        && (nonempty(entry.color) || nonempty(entry.talle)) && quantity(entry.cantidad),field);
      const key = JSON.stringify([entry.color,entry.talle]);
      check(!seen.has(key),field);
      seen.add(key);
      total += entry.cantidad;
    }
    check(total<=units,field);
  }

  function colorPhotos(value,field,units){
    check(Array.isArray(value) && value.length<=units,field);
    const seen = new Set();
    for(const entry of value){
      check(object(entry) && nonempty(entry.color) && !seen.has(entry.color),field);
      seen.add(entry.color);
      checkPhoto(entry.foto,field);
    }
  }

  function rental(value,field,legacy){
    check(nonempty(value.nombre) && date(value.fechaCompra) && positive(value.costo) && currency(value.costoCurrency),field);
    if(Object.hasOwn(value,"fotos")){
      check(Array.isArray(value.fotos) && value.fotos.length<=photoLimit,`${field}, fotos`);
      for(const photo of value.fotos) checkPhoto(photo,`${field}, fotos`);
    }
    if(value.variantes!==undefined) variants(value.variantes,`${field}, colores y talles`,value.cantidad ?? 1);
    if(value.fotosColor!==undefined) colorPhotos(value.fotosColor,`${field}, fotos por color`,value.cantidad ?? 1);
    // Older versions allowed a negative logistics adjustment. Preserve it on restore.
    check(optional(value.gastosLogisticos,Number.isFinite)
      && optional(value.costoArs,amount) && optional(value.costoUsd,amount),field);
    const purchase = value.costoFrozen===undefined ? value : {
      ...value, costoFrozen:quote(value.costoFrozen,field,legacy)
    };
    check(value.estado==="inventario" || value.estado==="vendido",field);
    if(!Object.hasOwn(value,"cantidad") && !Object.hasOwn(value,"ventas")){
      return sale(purchase,field,legacy,value.estado==="vendido");
    }
    check(quantity(value.cantidad),field);
    const flatSale = ["fechaVenta","precioVenta","precioVentaCurrency","precioVentaArs","precioVentaUsd",
      "precioVentaFrozen","precioVentaNeedsReview","gananciaNetaArs","margenPct"];
    check(flatSale.every(key => value[key]==null),field);
    let remaining = value.cantidad;
    const ventas = records(value.ventas,`${field}, venta`,(entry,saleField) => {
      check(quantity(entry.cantidad) && entry.cantidad<=remaining && optional(entry.descripcion,text),saleField);
      check(entry.color===undefined || text(entry.color),`${saleField}, color`);
      check(entry.talle===undefined || text(entry.talle),`${saleField}, talle`);
      if(entry.foto!==undefined) checkPhoto(entry.foto,`${saleField}, foto`);
      remaining -= entry.cantidad;
      return sale(entry,saleField,legacy,true);
    });
    check((value.estado==="vendido") === (remaining===0),field);
    return {...purchase, ventas};
  }

  function parseBackup(input){
    let value = input;
    if(text(value)){
      try{ value = JSON.parse(value); }
      catch{ throw new Error("La copia no es un archivo JSON válido."); }
    }
    check(object(value),"archivo");
    if(value.version!==1 && value.version!==2) throw new Error("La versión de esta copia no es compatible.");
    check(timestamp(value.exportDate),"fecha de exportación");
    const legacy = value.version===1;

    check(object(value.settings) && ["compra","venta"].includes(value.settings.defaultRateType)
      && typeof value.settings.alwaysVentaDefault==="boolean","preferencias");
    check(Array.isArray(value.methods) && value.methods.every(nonempty),"métodos de pago");
    check(object(value.rates)
      && optional(value.rates.compra,legacy?amount:positive)
      && optional(value.rates.venta,legacy?amount:positive)
      && optional(value.rates.fechaActualizacion,timestamp)
      && optional(value.rates.fetchedAt,timestamp),"cotización");

    const eventos = records(value.eventos,"eventos",event);
    const gastos = records(value.gastos,"gastos",(entry,field) => {
      if(legacy && entry.type==="evento"){
        const converted = event({...entry, description:entry.title},field);
        check(!eventos.some(existing => existing.id===entry.id),field);
        eventos.push(converted);
        return null;
      }
      check(optional(entry.category,text) && optional(entry.method,text) && optional(entry.note,text),field);
      return financialRecord(entry,field,legacy);
    }).filter(Boolean);
    const linkedSales = new Set();
    const ingresos = records(value.ingresos,"ingresos",(entry,field) => {
      check(text(entry.description),field);
      if(Object.hasOwn(entry,"loteId") || Object.hasOwn(entry,"ventaId")){
        check(identifier(entry.loteId) && identifier(entry.ventaId),field);
        const key = `${entry.loteId}:${entry.ventaId}`;
        check(!linkedSales.has(key),field);
        linkedSales.add(key);
      }
      const oldIncome = legacy && entry.currency===undefined && entry.ars===undefined && entry.usd===undefined;
      return financialRecord(oldIncome ? {...entry, currency:"ARS", ars:entry.amount, usd:null} : entry,field,legacy);
    });
    const fechasImp = records(value.fechasImp,"fechas importantes",(entry,field) => {
      check(date(entry.date) && nonempty(entry.description),field);
      return entry;
    });
    const rates = {...value.rates};
    if(rates.compra===0) rates.compra = null;
    if(rates.venta===0) rates.venta = null;
    const backup = {
      version:value.version, exportDate:value.exportDate, gastos, settings:value.settings,
      methods:value.methods, rates, eventos, ingresos, fechasImp
    };
    if(!legacy || Object.hasOwn(value,"rentabilidad")){
      backup.rentabilidad = records(value.rentabilidad,"rentabilidad",(entry,field) => rental(entry,field,legacy));
    }
    if(Object.hasOwn(value,"availableMoney")) backup.availableMoney = availableMoney(value.availableMoney);
    return structuredClone(backup);
  }

  function rawLegacy(){
    return Object.fromEntries(sections.map(section => [section,localStorage.getItem(legacyKeys[section])]));
  }

  function fingerprint(raw){
    // Retain a small comparison value instead of duplicating the original localStorage.
    let hash = 2166136261;
    const serialized = JSON.stringify(raw);
    for(let index=0;index<serialized.length;index++){
      hash = Math.imul(hash ^ serialized.charCodeAt(index),16777619);
    }
    return `${serialized.length}:${hash>>>0}`;
  }

  function legacyBackup(raw=rawLegacy()){
    const data = defaults();
    for(const section of sections){
      if(raw[section]===null) continue;
      try{ data[section] = JSON.parse(raw[section]); }
      catch{ throw new Error(`Los datos anteriores de «${section}» no se pudieron leer. Se conservó el almacenamiento original.`); }
    }
    return parseBackup({version:1, exportDate:new Date().toISOString(), ...data});
  }

  function database(){
    if(!databasePromise){
      databasePromise = new Promise((resolve,reject) => {
        let blocked = false;
        const request = indexedDB.open("gastos2",1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName);
        request.onblocked = () => {
          blocked = true;
          reject(new Error("Cerrá las otras pestañas de Gastos2 y volvé a intentarlo."));
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if(blocked){ db.close(); return; }
          db.onversionchange = () => {
            db.close();
            databasePromise = undefined;
            readyPromise = undefined;
          };
          resolve(db);
        };
      }).catch(error => {
        databasePromise = undefined;
        throw error;
      });
    }
    return databasePromise;
  }

  async function transaction(mode,work){
    const db = await database();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(storeName,mode);
      const store = tx.objectStore(storeName);
      let result, failure;
      const finish = value => { result = value; };
      const guard = handler => event => {
        try{ handler(event); }
        catch(error){
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error("No se pudieron guardar los datos."));
      guard(() => work(store,finish,guard))();
    });
  }

  function snapshot(current){
    return {
      revision:current.revision,
      data:withAvailableMoney(current.data),
      capturedAt:current.capturedAt,
      migratedLegacy:current.migratedLegacy===true,
      canUndo:current.undoRevision===current.revision,
      hasPrevious:current.undoRevision!==null
    };
  }

  function pickData(backup){
    const data=Object.fromEntries(sections.map(section => [section,backup[section]]));
    if(data.rentabilidad){
      data.rentabilidad = data.rentabilidad.map(lot => {
        const item = {...lot};
        if(lot.fotos) item.fotos = lot.fotos.map(localPhoto);
        if(lot.fotosColor) item.fotosColor = lot.fotosColor.map(entry => ({...entry,foto:localPhoto(entry.foto)}));
        if(lot.ventas) item.ventas = lot.ventas.map(sale => sale.foto===undefined ? sale
          : {...sale,foto:localPhoto(sale.foto)});
        return item;
      });
    }
    if(Object.hasOwn(backup,"availableMoney")) data.availableMoney=backup.availableMoney;
    return withAvailableMoney(data);
  }

  function ready(){
    if(!readyPromise){
      readyPromise = transaction("readwrite",(store,finish,guard) => {
        const request = store.get("current");
        request.onsuccess = guard(() => {
          if(request.result) return;
          const raw = rawLegacy();
          const data = pickData(legacyBackup(raw));
          store.put({
            revision:0,data,undoRevision:null,legacyFingerprint:fingerprint(raw),
            migratedLegacy:Object.values(raw).some(value=>value!==null)
          },"current");
        });
      }).catch(error => {
        readyPromise = undefined;
        throw error;
      });
    }
    return readyPromise;
  }

  async function withCurrent(mode,work){
    await ready();
    return transaction(mode,(store,finish,guard) => {
      const request = store.get("current");
      request.onsuccess = guard(() => work(request.result,store,finish,guard));
    });
  }

  function notify(){
    for(const listener of listeners) listener();
  }
  function setupNotifications(){
    if(channel || typeof BroadcastChannel==="undefined") return;
    try{
      channel = new BroadcastChannel("gastos2-changes");
      channel.addEventListener("message",notify);
    }catch{ /* Storage notifications and focus refresh are also supported. */ }
  }
  function announce(){
    setupNotifications();
    try{
      if(channel) channel.postMessage("changed");
      else localStorage.setItem(updateSignal,`${Date.now()}:${Math.random()}`);
    }catch{ /* The app also reads again when a tab receives focus. */ }
  }
  addEventListener("storage",event => {
    if(event.key===updateSignal) notify();
  });

  function read(){
    return withCurrent("readonly",(current,store,finish) => finish(snapshot(current)));
  }
  function subscribe(callback){
    setupNotifications();
    listeners.add(callback);
    return () => listeners.delete(callback);
  }
  async function legacyChanged(){
    return withCurrent("readonly",(current,store,finish) => finish(current.legacyFingerprint!==fingerprint(rawLegacy())));
  }

  async function change(work){
    const result = await withCurrent("readwrite",work);
    if(result.changed) announce();
    return snapshot(result.current);
  }
  function commit(store,finish,current){
    store.put(current,"current");
    finish({current, changed:true});
  }
  function requireRevision(current,expected){
    if(current.revision!==expected){
      throw new Error("Los datos cambiaron en otra pestaña. Revisá la vista previa y volvé a intentarlo.");
    }
  }

  function update(mutator, preserveUndo=false){
    return change((current,store,finish) => {
      const data = structuredClone(withAvailableMoney(current.data));
      const changed = mutator(data);
      if(changed===false){
        finish({current, changed:false});
        return;
      }
      if(changed && typeof changed.then==="function") throw new TypeError("La operación de guardado debe ser sincrónica.");
      availableMoney(data.availableMoney);
      const revision = current.revision+1;
      const undoRevision = preserveUndo && current.undoRevision===current.revision
        ? revision
        : current.undoRevision;
      commit(store,finish,{...current,revision,data,undoRevision});
    });
  }
  function updateRates(quote){
    return update(data => {
      const current = data.rates;
      if(current.fechaActualizacion===quote.fechaActualizacion &&
        current.compra===quote.compra && current.venta===quote.venta) return false;
      if(Date.parse(current.fechaActualizacion)>Date.parse(quote.fechaActualizacion)) return false;
      data.rates = quote;
    },true);
  }
  function restore(input,expectedRevision){
    return change((current,store,finish) => {
      requireRevision(current,expectedRevision);
      const backup = parseBackup(input);
      const data = pickData(backup);
      if(!Object.hasOwn(backup,"rentabilidad")) data.rentabilidad = current.data.rentabilidad;
      const revision = current.revision+1;
      store.put({...current,capturedAt:new Date().toISOString()},"previous");
      commit(store,finish,{...current, revision, data, undoRevision:revision});
    });
  }
  function previous(){
    return withCurrent("readonly",(current,store,finish,guard) => {
      const request = store.get("previous");
      request.onsuccess = guard(() => finish(request.result ? snapshot(request.result) : null));
    });
  }
  function undo(expectedRevision){
    return change((current,store,finish,guard) => {
      requireRevision(current,expectedRevision);
      if(current.undoRevision!==current.revision) throw new Error("Hay cambios nuevos. Podés exportar la copia anterior para revisarla.");
      const request = store.get("previous");
      request.onsuccess = guard(() => {
        if(!request.result) throw new Error("No hay una copia anterior para recuperar.");
        store.delete("previous");
        commit(store,finish,{...current, revision:current.revision+1, data:withAvailableMoney(request.result.data), undoRevision:null});
      });
    });
  }

  globalThis.GastosStorage = {
    photoLimit,photoMaxSide,photoMaxBytes,photoMaxZoom,exportPhotos,
    open:read,read,update,updateRates,parseBackup,restore,undo,previous,subscribe,legacyBackup,legacyChanged,legacyRaw:rawLegacy
  };
})();
