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
  function record(value,field){
    check(object(value) && text(value.id) && /^[\w.-]+$/.test(value.id),field);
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

  function rental(value,field,legacy){
    check(nonempty(value.nombre) && date(value.fechaCompra) && positive(value.costo) && currency(value.costoCurrency),field);
    // Older versions allowed a negative logistics adjustment. Preserve it on restore.
    check(optional(value.gastosLogisticos,Number.isFinite)
      && optional(value.costoArs,amount) && optional(value.costoUsd,amount),field);
    check(value.estado==="inventario" || value.estado==="vendido",field);
    if(value.estado==="vendido"){
      check(date(value.fechaVenta) && positive(value.precioVenta) && currency(value.precioVentaCurrency),field);
    }
    check(optional(value.fechaVenta,date) && optional(value.precioVenta,positive)
      && optional(value.precioVentaCurrency,currency)
      && optional(value.precioVentaArs,amount) && optional(value.precioVentaUsd,amount)
      && optional(value.gananciaNetaArs,Number.isFinite) && optional(value.margenPct,Number.isFinite),field);
    quote(value.costoFrozen,field,legacy);
    quote(value.precioVentaFrozen,field,legacy);
    return value;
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
    const ingresos = records(value.ingresos,"ingresos",(entry,field) => {
      check(text(entry.description),field);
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
    open:read,read,update,updateRates,parseBackup,restore,undo,previous,subscribe,legacyBackup,legacyChanged,legacyRaw:rawLegacy
  };
})();
