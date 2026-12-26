// Config
const BLUE_URL="https://dolarapi.com/v1/dolares/blue";
const BLUE_HISTORY_URL="https://raw.githubusercontent.com/enzonotario/argentinadatos.com/main/datos/v1/cotizaciones/dolares/blue/index.json";
const BLUE_HISTORY_CACHE="gastos2-blue-history";
const BLUE_HISTORY_TTL=3*60*60*1000;
const BLUE_HISTORY_SOURCE='<a class="quoteSource" href="https://argentinadatos.com/" target="_blank" rel="noopener noreferrer">ArgentinaDatos</a>';
const $=id=>document.getElementById(id);
const choiceSync=new WeakMap();

// Estado
let gastos=[], settings={}, rates={}, methods=[];
let ratesOnline=false;
let historicalBlueRows=[], historicalBlueRequest=null, historicalBlueRetryAt=0;
const historicalBlueQuotes=new Map();
let eventos=[], ingresos=[], fechasImp=[], rentabilidad=[];
let snapshot=null, editingExpense=null, editingIncome=null, editingEvent=null, editingDate=null, sellingItem=null;
let conversionDraft=null, backupDraft=null, availableDraft=null, quantityDraft=null, saleSource=null;
let newProductPhotos, editProductPhotos, photoDraft=null;
let newSaleDetails, editSaleDetails, saleDetailsDraft=null;
let newVariants, editVariants, variantsDraft=null;
let calCurrent=new Date(); calCurrent.setDate(1);
let calSelectedISO=todayISO();
let monthGroup="category";
let historyDayISO=null;
let currentView="add";
let expenseFormRevision=0, expenseSavedTimer, recentExpenseId=null, monthFlashTimer;

function initTheme(){
  const palette=[
    ["menta","Menta","#87f1d4"],["lima","Lima","#b5f43a"],
    ["esmeralda","Esmeralda","#46e3b1"],["cian","Cian","#55e6f3"],
    ["azul","Azul","#87b5ff"],["violeta","Violeta","#b198ff"],
    ["lila","Lila","#d2acff"],["rosa","Rosa","#ff92c5"],
    ["rojo","Rojo","#ff8589"],["naranja","Naranja","#ff9e60"],
    ["ambar","Ámbar","#ffc95d"],["hueso","Hueso","#f5f1e7"]
  ];
  const root=document.documentElement;
  const options=[];
  function applyTheme([theme,,color]){
    root.dataset.theme=theme;
    root.style.setProperty("--accent",color);
    document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue("--bg").trim();
    options.forEach(button=>button.setAttribute("aria-pressed",button.dataset.themeChoice===theme));
  }
  document.querySelectorAll(".themeChoice").forEach(group=>{
    for(const entry of palette){
      const [theme,label,color]=entry;
      const button=document.createElement("button");
      button.type="button";
      button.dataset.themeChoice=theme;
      button.style.setProperty("--swatch",color);
      button.textContent=label;
      button.onclick=()=>{
        applyTheme(entry);
        try{ localStorage.setItem("gastos2_theme",theme); }catch{}
      };
      group.append(button);
      options.push(button);
    }
  });
  let saved;
  try{ saved=localStorage.getItem("gastos2_theme"); }catch{}
  applyTheme(palette.find(([theme])=>theme===saved)||palette[0]);
}

function initNavigation(){
  const menu=$("sidebar");
  document.querySelectorAll("button[data-view]").forEach(button=>{
    button.onclick=()=>showView(button.dataset.view);
  });
  $("btnMenuToggle").onclick=()=>menu.showModal();
  $("btnCloseMenu").onclick=()=>menu.close();
  menu.onclick=event=>{
    if(event.target!==menu) return;
    const rect=menu.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom) menu.close();
  };

  for(const button of [$("btnBell"),$("btnUserMenu")]){
    const panel=$(button.getAttribute("aria-controls"));
    function setOpen(open){
      if(open&&panel.id==="bellDropdown") renderBellDropdown();
      button.setAttribute("aria-expanded",open);
      panel.classList.toggle("open",open);
    }
    button.onclick=()=>setOpen(!panel.classList.contains("open"));
    document.addEventListener("click",event=>{
      if(!button.parentElement.contains(event.target)) setOpen(false);
    });
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&panel.classList.contains("open")&&!document.querySelector("dialog[open]")){
        setOpen(false);
        button.focus();
      }
    });
  }
}

async function init(){
  initTheme();
  $("btnLegacyBackup").onclick=exportLegacyBackup;
  try{
    applySnapshot(await GastosStorage.open());
  }catch(error){
    showStorageNotice(`No se pudo abrir el almacenamiento. ${error.message}`,true);
    return;
  }
  initNavigation();
  document.addEventListener("click",event=>{
    const conversion=event.target.closest("button[data-conversion]");
    if(conversion) openConversion(conversion.dataset.conversion,conversion.dataset.record,conversion.dataset.sale);
  });

  // Defaults
  setChoiceValue("date",todayISO());
  setChoiceValue("filterMonth",monthISO(new Date()));
  setChoiceValue("eventDate",todayISO());
  setChoiceValue("eventTime",getCurrentTime());
  setChoiceValue("ingresoDate",todayISO());
  setChoiceValue("filterEventMonth",monthISO(new Date()));
  setChoiceValue("filterIngresoMonth",monthISO(new Date()));
  setChoiceValue("fechaImpDate",todayISO());
  setChoiceValue("rentFechaCompra",todayISO());

  // Settings
  setChoiceValue("defaultRateType",settings.defaultRateType);
  updateAlwaysVentaBtn();
  $("btnToggleAlwaysVenta").onclick=async()=>{
    if(await commit(data=>{data.settings.alwaysVentaDefault=!data.settings.alwaysVentaDefault;}, "btnToggleAlwaysVenta")&&!editingExpense){
      applyDefaultRateType(); updatePreview();
    }
  };
  $("defaultRateType").onchange=async()=>{
    const type=$("defaultRateType").value;
    if(await commit(data=>{data.settings.defaultRateType=type;}, "defaultRateType")&&!editingExpense){
      applyDefaultRateType(); updatePreview();
    }
    setChoiceValue("defaultRateType",settings.defaultRateType);
  };

  // Form listeners
  ["currency","amount","category","method","rateType","note","date"].forEach(id=>{
    $(id).addEventListener("input",onExpenseInput);
    $(id).addEventListener("change",onExpenseInput);
  });

  $("btnSave").onclick=onSave;
  $("btnCancelExpense").onclick=resetExpense;
  $("btnExportCsv").onclick=exportCSV;

  // Historial filters
  $("filterMonth").onchange=()=>{historyDayISO=null;renderList();};
  $("filterText").oninput=renderList;

  // Rates
  $("btnRefreshRates").onclick=refreshRates;

  // Methods
  $("btnAddMethod").onclick=addMethodFromUI;

  // Calendario
  $("calPrev").onclick=()=>showMonth(addMonths(calCurrent,-1));
  $("calNext").onclick=()=>showMonth(addMonths(calCurrent,1));
  $("calToday").onclick=()=>{calSelectedISO=todayISO();showMonth(addMonths(new Date(),0));};
  $("btnMonthEmpty").onclick=()=>showView("add");
  document.querySelectorAll("[data-month-group]").forEach(button=>button.onclick=()=>{
    monthGroup=button.dataset.monthGroup;
    renderMonth();
  });

  // Mes -> Historial
  $("btnDayToHistory").onclick=()=>{historyDayISO=calSelectedISO;setChoiceValue("filterMonth",historyDayISO.slice(0,7));$("filterText").value="";showView("list");renderList();};

  // Historial -> Mes
  $("btnHistoryToMonth").onclick=()=>{const m=$("filterMonth").value||monthISO(new Date());const [y,mo]=m.split("-").map(Number);if(historyDayISO)calSelectedISO=historyDayISO;showView("month");showMonth(new Date(y,mo-1,1));};

  // Quitar filtro día en historial
  $("btnClearDayFilter").onclick=()=>{historyDayISO=null;renderList();};
  $("btnSaveEvent").onclick=onSaveEvent;
  $("btnCancelEvent").onclick=()=>resetEvent(true);
  $("filterEventMonth").onchange=renderEventsList;
  $("btnSaveIngreso").onclick=onSaveIngreso;
  $("btnCancelIngreso").onclick=()=>resetIncome(true);
  $("filterIngresoMonth").onchange=()=>{renderIngresosList();renderBalance();};
  $("btnAvailableARS").onclick=()=>openAvailableMoney("ARS");
  $("btnAvailableUSD").onclick=()=>openAvailableMoney("USD");
  $("availableMoneyForm").onsubmit=saveAvailableMoney;
  $("availableMoneyInput").oninput=clearAvailableError;
  $("btnCancelAvailableMoney").onclick=()=>$("availableMoneyDialog").close();
  $("availableMoneyDialog").oncancel=event=>{if($("btnSaveAvailableMoney").disabled) event.preventDefault();};
  $("availableMoneyDialog").onclose=()=>{
    if($("availableMoneyDialog").open||!availableDraft) return;
    $(`btnAvailable${availableDraft.currency}`).focus();
    availableDraft=null;
  };
  $("btnSaveFechaImp").onclick=onSaveFechaImp;
  $("btnCancelFechaImp").onclick=()=>resetImportantDate(true);
  $("btnSaveRent").onclick=onSaveRent;
  newProductPhotos=GastosPhotos.createEditor($("rentPhotos"),$("btnSaveRent"));
  editProductPhotos=GastosPhotos.createEditor($("editPhotos"),$("btnSavePhotos"));
  $("btnSavePhotos").onclick=saveProductPhotos;
  $("btnCancelPhotos").onclick=()=>$("photoDialog").close();
  $("photoDialog").oncancel=event=>{if($("btnCancelPhotos").disabled) event.preventDefault();};
  $("photoDialog").onclose=()=>{
    if($("photoDialog").open) return;
    photoDraft=null;
    editProductPhotos.reset();
  };
  newSaleDetails=GastosPhotos.createSaleDetails($("rentSaleDetails"));
  editSaleDetails=GastosPhotos.createSaleDetails($("editSaleDetails"));
  $("btnSaveSaleDetails").onclick=saveSaleDetails;
  $("btnCancelSaleDetails").onclick=()=>$("editSaleDialog").close();
  $("editSaleDialog").oncancel=event=>{if($("btnSaveSaleDetails").disabled) event.preventDefault();};
  $("editSaleDialog").onclose=()=>{
    if($("editSaleDialog").open) return;
    saleDetailsDraft=null;
    editSaleDetails.reset();
  };
  newVariants=GastosVariants.createEditor($("rentVariants"),()=>newProductPhotos.photos);
  editVariants=GastosVariants.createEditor($("editVariants"),()=>variantsDraft?.fotos??[]);
  $("variantsForm").onsubmit=saveVariants;
  $("variantsForm").oninput=()=>{$("variantsError").textContent="";};
  $("btnCancelVariants").onclick=()=>$("variantsDialog").close();
  $("variantsDialog").oncancel=event=>{if($("btnSaveVariants").disabled) event.preventDefault();};
  $("variantsDialog").onclose=()=>{
    if($("variantsDialog").open) return;
    variantsDraft=null;
    editVariants.reset();
  };
  $("rentNew").open=!rentabilidad.length;
  $("rentNew").oninput=previewPurchase;
  $("rentQuantityInput").oninput=previewQuantity;
  $("rentQuantityForm").onsubmit=saveQuantity;
  $("btnCancelQuantity").onclick=()=>$("rentQuantityDialog").close();
  $("rentQuantityDialog").onclose=()=>{quantityDraft=null;};
  $("btnVentaAdjust").onclick=()=>adjustQuantity(sellingItem);
  $("rentVentaPanel").oninput=previewSale;
  $("rentVentaPanel").onclose=()=>{
    if($("rentVentaPanel").open) return;
    sellingItem=null;
    saleSource=null;
    newSaleDetails.reset();
  };
  $("btnConfirmVenta").onclick=onConfirmVenta;
  $("btnCancelVenta").onclick=()=>$("rentVentaPanel").close();

  // Backup
  $("btnExportBackup").onclick=exportBackup;
  $("btnImportBackup").onclick=()=>$("inputImportBackup").click();
  $("btnPreviousBackup").onclick=previewPreviousBackup;
  $("inputImportBackup").onchange=importBackup;
  $("btnConfirmBackup").onclick=confirmBackup;
  $("btnDownloadPrevious").onclick=()=>downloadBackup(backupDraft.backup,"previa-");
  $("btnCancelBackup").onclick=()=>$("backupDialog").close();
  $("backupDialog").onclose=()=>{if(!$("backupDialog").open) backupDraft=null;};
  $("backupDialog").oncancel=event=>{if($("btnConfirmBackup").disabled) event.preventDefault();};
  $("btnUseAvailableQuote").onclick=()=>completeConversion(conversionDraft?.quote,"btnUseAvailableQuote");
  $("manualQuote").onsubmit=submitManualQuote;
  $("btnCancelConversion").onclick=()=>$("conversionDialog").close();
  $("conversionDialog").onclose=()=>{if(!$("conversionDialog").open) conversionDraft=null;};
  $("conversionDialog").oncancel=event=>{if($("btnCancelConversion").disabled) event.preventDefault();};

  // Inicial
  initChoices();
  initDatePicker();
  initTimePicker();
  applyDefaultRateType();
  renderApp();
  showView("add");
  addSwipeNavigation();
  document.body.dataset.storage="ready";
  openSaleLink();
  window.addEventListener("hashchange",openSaleLink);
  GastosStorage.subscribe(syncStorage);
  window.addEventListener("focus",syncStorage);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden) syncStorage();});
  window.addEventListener("storage",checkLegacyStorage);
  try{
    if(snapshot.migratedLegacy&&!localStorage.getItem("gastos2_migration_notice")){
      showStorageNotice("Actualizamos el almacenamiento. Recargá las otras pestañas que tuvieras abiertas con la versión anterior de Gastos2.");
      localStorage.setItem("gastos2_migration_notice","1");
    }
  }catch{ /* El aviso no afecta al guardado en IndexedDB. */ }
  checkLegacyStorage();
  refreshRates().catch(()=>{});

  setTimeout(checkFechasProximas, 600);
}

function normalizeRecord(collection,record){
  if(collection==="gastos") return GastosFinance.normalizeExpense(record);
  if(collection==="ingresos") return GastosFinance.normalizeIncome(record);
  if(collection==="rentabilidad") return GastosFinance.normalizeLot(record);
  return record;
}

function applySnapshot(next){
  snapshot=next;
  const data=next.data;
  gastos=data.gastos.map(record=>normalizeRecord("gastos",record));
  ingresos=data.ingresos.map(record=>normalizeRecord("ingresos",record));
  rentabilidad=data.rentabilidad.map(record=>normalizeRecord("rentabilidad",record));
  ({settings,methods,eventos,fechasImp}=data);
  if(JSON.stringify(data.rates)!==JSON.stringify(rates)) ratesOnline=false;
  rates=data.rates;
}

function renderApp(){
  setChoiceValue("defaultRateType",settings.defaultRateType);
  updateAlwaysVentaBtn();
  renderCatDatalist();
  renderMethodsSelect();
  renderMethodsManager();
  renderRates();
  updatePreview();
  renderList();
  renderCalendar();
  renderDayDetails();
  renderMonth();
  renderEventsList();
  renderIngresosList();
  renderIncomeBalances();
  renderBalance();
  renderFechasImpList();
  renderRentabilidad();
  previewPurchase();
  if($("rentVentaPanel").open) previewSale();
  updateBellDot();
  if($("bellDropdown").classList.contains("open")) renderBellDropdown();
  $("btnPreviousBackup").hidden=!snapshot.hasPrevious;
}

async function syncStorage(){
  try{
    const next=await GastosStorage.read();
    if(next.revision>snapshot.revision) acceptSnapshot(next);
    else if(currentView==="ingresos") renderIncomeBalances();
  }catch(error){
    showStorageNotice(`No se pudieron leer los cambios. ${error.message}`);
  }
}

function acceptSnapshot(next){
  if(next.revision<=snapshot.revision) return;
  applySnapshot(next);
  renderApp();
}

async function commit(change,controlId,statusId){
  const control=controlId&&$(controlId);
  if(control?.disabled) return false;
  if(control){
    control.disabled=true;
    syncChoice(control);
  }
  try{
    acceptSnapshot(await GastosStorage.update(change));
    return true;
  }catch(error){
    const message=error.name==="QuotaExceededError"
      ?"No queda espacio en el dispositivo. Liberá espacio o quitá fotos y volvé a intentar."
      :error.message||"No se pudo guardar el cambio.";
    if(statusId) $(statusId).textContent=message;
    else showToast(message,"error");
    return false;
  }finally{
    if(control){
      control.disabled=false;
      syncChoice(control);
    }
  }
}

function changeRecord(data,collection,previous,next){
  const list=data[collection];
  if(!previous){
    list.unshift(next);
    return;
  }
  const index=list.findIndex(record=>record.id===previous.id);
  if(index<0||JSON.stringify(normalizeRecord(collection,list[index]))!==JSON.stringify(previous)){
    throw new Error("El registro cambió en otra pestaña. Volvé a abrirlo para aplicar tus cambios.");
  }
  if(next) list[index]=next;
  else list.splice(index,1);
}

function showStorageNotice(message,canExport=false){
  $("storageNotice").hidden=false;
  $("storageNoticeText").textContent=message;
  $("btnLegacyBackup").hidden=!canExport;
}

async function checkLegacyStorage(){
  try{
    if(await GastosStorage.legacyChanged()){
      showStorageNotice("Una pestaña con la versión anterior guardó datos. Exportá esos datos para revisarlos y recargá las otras pestañas de Gastos2.",true);
    }
  }catch(error){ console.warn(error); }
}

function showView(which){
  if($("sidebar").open) $("sidebar").close();
  if(which!==currentView) window.scrollTo(0,0);
  currentView = which;
  document.body.setAttribute("data-view", which);
  const top=document.getElementById("topPanels");
  if(top) top.style.display=(which==="add")?"":"none";
  $("panelRates").style.display=(which==="add")?"":"none";
  $("viewAdd").style.display=(which==="add")?"block":"none";
  $("viewList").style.display=(which==="list")?"block":"none";
  $("viewMonth").style.display=(which==="month")?"block":"none";
  $("viewEvents").style.display=(which==="events")?"block":"none";
  $("viewIngresos").style.display=(which==="ingresos")?"block":"none";
  $("viewRentabilidad").style.display=(which==="rentabilidad")?"block":"none";
  document.querySelectorAll("button[data-view]").forEach(button=>{
    if(button.dataset.view===which) button.setAttribute("aria-current","page");
    else button.removeAttribute("aria-current");
  });
  $("btnMenuToggle").classList.toggle("active",which==="month"||which==="events");
  if(which==="list") highlightRecentExpense();
  if(which==="ingresos"){renderIncomeBalances();renderBalance();}
  if(which==="rentabilidad") renderRentabilidad();
}

// Rates
async function refreshRates(){
  const button=$("btnRefreshRates");
  button.disabled=true;
  $("blueStatus").classList.remove("online");
  $("blueStatus").textContent="Consultando…";
  try{
    const res=await fetch(BLUE_URL,{cache:"no-store",signal:AbortSignal.timeout(10000)});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const data=await res.json();
    const updated={compra:Number(data.compra), venta:Number(data.venta), fechaActualizacion:data.fechaActualizacion, fetchedAt:new Date().toISOString()};
    if(!rateValue(updated.compra)||!rateValue(updated.venta)||
      typeof updated.fechaActualizacion!=="string"||!rateDateLabel(updated.fechaActualizacion)) throw new Error("Cotización inválida");
    acceptSnapshot(await GastosStorage.updateRates(updated));
    ratesOnline=rates.compra===updated.compra&&rates.venta===updated.venta&&rates.fechaActualizacion===updated.fechaActualizacion;
  }catch{
    ratesOnline=false;
  }finally{
    button.disabled=false;
    renderRates();
    updatePreview();
  }
}
function rateValue(value){
  const rate=Number(value);
  return Number.isFinite(rate)&&rate>0?rate:null;
}
function rateDateLabel(value){
  const date=new Date(/^\d{4}-\d{2}-\d{2}$/.test(value)?`${value}T00:00:00`:value||"");
  if(/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(date.getTime())) return date.toLocaleDateString("es-AR");
  return Number.isFinite(date.getTime())?date.toLocaleString("es-AR"):"";
}
function renderBluePrice(id,value){
  const price=$(id);
  if(!value){ price.textContent="—"; return; }
  const [pesos,centavos]=fmtARS(value).split(",");
  price.textContent=pesos;
  if(centavos){
    const fraction=document.createElement("small");
    fraction.textContent=","+centavos;
    price.append(fraction);
  }
}
function renderRates(){
  const compra=rateValue(rates?.compra), venta=rateValue(rates?.venta);
  renderBluePrice("blueCompra",compra);
  renderBluePrice("blueVenta",venta);
  $("blueUpdated").textContent=rateDateLabel(rates?.fechaActualizacion)||rateDateLabel(rates?.fetchedAt)||"—";
  $("blueStatus").classList.toggle("online",ratesOnline);
  $("blueStatus").textContent=ratesOnline?"En línea":compra||venta?"Última cotización guardada":"Sin cotización disponible";
}

async function historicalBlueData(){
  const cache=await globalThis.caches?.open(BLUE_HISTORY_CACHE).catch(()=>null);
  const response=await cache?.match(BLUE_HISTORY_URL).catch(()=>null);
  const timestamp=Number(response?.headers.get("X-Gastos2-Fetched-At"));
  const cached=response?await response.json().catch(()=>null):null;
  const now=Date.now();
  if(Array.isArray(cached)&&now<timestamp+BLUE_HISTORY_TTL){
    return {rows:cached,retryAt:timestamp+BLUE_HISTORY_TTL};
  }
  try{
    const response=await fetch(BLUE_HISTORY_URL,{signal:AbortSignal.timeout(7000)});
    if(!response.ok) throw new Error("Cotizaciones no disponibles");
    const text=await response.text(), rows=JSON.parse(text);
    if(!Array.isArray(rows)||!rows.some(row=>GastosFinance.historicalBlueQuote(row,row?.fecha,"venta"))){
      throw new Error("Cotizaciones inválidas");
    }
    const fetchedAt=Date.now();
    await cache?.put(BLUE_HISTORY_URL,new Response(text,{
      headers:{"Content-Type":"application/json","X-Gastos2-Fetched-At":String(fetchedAt)}
    })).catch(()=>{});
    return {rows,retryAt:fetchedAt+BLUE_HISTORY_TTL};
  }catch{
    return {rows:Array.isArray(cached)?cached:historicalBlueRows,retryAt:Date.now()+30000};
  }
}

function requestHistoricalBlue(){
  if(historicalBlueRequest||Date.now()<historicalBlueRetryAt) return historicalBlueRequest;
  historicalBlueRequest=historicalBlueData().then(({rows,retryAt})=>{
    historicalBlueRows=rows;
    historicalBlueQuotes.clear();
    historicalBlueRetryAt=retryAt;
  }).finally(()=>{
    historicalBlueRequest=null;
    updatePreview();
  });
  return historicalBlueRequest;
}

function datedExpenseQuote(date,type){
  const today=todayISO();
  if(date===today) return availableQuote(type);
  if(date>today) return null;
  const key=`${date} ${type}`;
  if(!historicalBlueQuotes.has(key)){
    historicalBlueQuotes.set(key,GastosFinance.historicalBlueQuote(historicalBlueRows,date,type));
  }
  return historicalBlueQuotes.get(key);
}

// Settings
function updateAlwaysVentaBtn(){ $("btnToggleAlwaysVenta").setAttribute("aria-pressed",!!settings.alwaysVentaDefault); }
function applyDefaultRateType(){ setChoiceValue("rateType",settings.alwaysVentaDefault?"venta":settings.defaultRateType); }

// Selectores
function syncChoice(select){
  choiceSync.get(select)?.();
}
function setChoiceValue(id,value){
  const select=$(id);
  select.value=value;
  syncChoice(select);
}
function chooseOption(select,option){
  if(!option.disabled) chooseValue(select,option.value);
}
function chooseValue(input,value){
  if(input.disabled||input.value===value) return;
  input.value=value;
  input.dispatchEvent(new Event("input",{bubbles:true}));
  input.dispatchEvent(new Event("change",{bubbles:true}));
}
function mountChoice(select,label,control,sync,focusCurrent){
  choiceSync.set(select,sync);
  select.addEventListener("input",sync);
  select.addEventListener("change",sync);
  new MutationObserver(sync).observe(select,{attributes:true,attributeFilter:["disabled"]});
  label.addEventListener("click",event=>{
    event.preventDefault();
    focusCurrent();
  });
  select.after(control);
  select.hidden=true;
  sync();
}
function initChoices(){
  document.querySelectorAll("select[data-choice]").forEach(select=>{
    const label=select.labels[0];
    if(!label) return;
    if(!label.id) label.id=`${select.id}Label`;
    if(select.dataset.choice==="segments") createChoiceSegments(select,label);
    else if(select.dataset.choice==="picker") createMethodPicker(select,label);
  });
}
function createChoiceSegments(select,label){
  const group=document.createElement("div");
  group.className="segmentedChoice";
  group.setAttribute("role","group");
  group.setAttribute("aria-labelledby",label.id);
  const segments=Array.from(select.options,option=>{
    const button=document.createElement("button");
    button.type="button";
    button.textContent=option.dataset.choiceLabel||option.label;
    button.addEventListener("click",()=>chooseOption(select,option));
    group.appendChild(button);
    return {button,option};
  });
  let focusedBeforeDisable;
  const sync=()=>{
    if(select.disabled){
      const focused=segments.find(({button})=>button===document.activeElement);
      if(focused) focusedBeforeDisable=focused.button;
    }
    segments.forEach(({button,option})=>{
      button.setAttribute("aria-pressed",String(option.selected));
      button.disabled=select.disabled||option.disabled;
    });
    if(!select.disabled&&focusedBeforeDisable){
      if(document.activeElement===document.body&&!focusedBeforeDisable.disabled&&group.getClientRects().length){
        focusedBeforeDisable.focus();
      }
      focusedBeforeDisable=null;
    }
  };
  const focusCurrent=()=>segments.find(({button,option})=>option.selected&&!button.disabled)?.button.focus();
  mountChoice(select,label,group,sync,focusCurrent);
}
function createMethodPicker(select,label){
  const dialog=$("methodPicker"), optionsList=$("methodOptions"), closeButton=$("btnCloseMethodPicker");
  if(!optionsList||!closeButton||typeof dialog?.showModal!=="function") return;

  const trigger=document.createElement("button"), valueLabel=document.createElement("span");
  trigger.type="button";
  trigger.className="methodPickerTrigger";
  valueLabel.id=`${select.id}ChoiceValue`;
  trigger.appendChild(valueLabel);
  trigger.setAttribute("aria-labelledby",`${label.id} ${valueLabel.id}`);
  trigger.setAttribute("aria-haspopup","dialog");
  trigger.setAttribute("aria-controls",dialog.id);
  trigger.setAttribute("aria-expanded","false");
  let buttons=[];
  const sync=()=>{
    const option=select.selectedOptions[0];
    valueLabel.textContent=option?.value?option.label:"Elegir método";
    trigger.disabled=select.disabled;
    if(!dialog.open) return;

    const options=Array.from(select.options);
    const previousFocus=buttons.find(button=>button===document.activeElement)?.value;
    const optionLabel=option=>option.value?option.label:"Sin método";
    if(buttons.length!==options.length||options.some((option,index)=>buttons[index].value!==option.value||buttons[index].textContent!==optionLabel(option))){
      buttons=options.map(option=>{
        const button=document.createElement("button");
        button.type="button";
        button.className="methodOption";
        button.value=option.value;
        button.textContent=optionLabel(option);
        button.addEventListener("click",()=>{
          const current=Array.from(select.options).find(option=>option.value===button.value);
          if(!current||select.disabled||current.disabled) return;
          chooseOption(select,current);
          dialog.close();
        });
        return button;
      });
      optionsList.replaceChildren(...buttons);
    }
    buttons.forEach((button,index)=>{
      const choice=options[index];
      button.disabled=select.disabled||choice.disabled;
      button.setAttribute("aria-pressed",String(choice.selected));
      button.classList.toggle("is-current",choice.selected);
    });
    if(previousFocus!==undefined&&!optionsList.contains(document.activeElement)){
      (buttons.find(button=>button.value===previousFocus&&!button.disabled)||
        optionsList.querySelector(".is-current:not(:disabled)")||closeButton).focus();
    }
  };
  trigger.addEventListener("click",()=>{
    if(dialog.open) return;
    dialog.showModal();
    trigger.setAttribute("aria-expanded","true");
    sync();
    (optionsList.querySelector(".is-current:not(:disabled)")||closeButton).focus();
  });
  closeButton.addEventListener("click",()=>dialog.close());
  dialog.addEventListener("close",()=>{
    if(dialog.open) return;
    trigger.setAttribute("aria-expanded","false");
    trigger.focus();
  });
  mountChoice(select,label,trigger,sync,()=>trigger.focus());
}

function civilDate(year,month,day=1){
  const date=new Date(0);
  date.setUTCFullYear(year,month,day);
  return date;
}
function parseCivilDate(value){
  const [year,month,day=1]=value.split("-").map(Number);
  return civilDate(year,month-1,day);
}
function initDatePicker(){
  const dialog=$("datePicker");
  if(typeof dialog?.showModal!=="function") return;
  const title=$("datePickerTitle"), previous=$("datePickerPrev"), next=$("datePickerNext");
  const period=$("datePickerPeriod"), weekdays=$("datePickerWeekdays"), options=$("datePickerOptions");
  const todayButton=$("datePickerToday"), clearButton=$("datePickerClear");
  options.setAttribute("role","group");
  clearButton.textContent="Todos los meses";
  const dateValue=new Intl.DateTimeFormat("es-AR",{day:"2-digit",month:"2-digit",year:"numeric",timeZone:"UTC"});
  const dayName=new Intl.DateTimeFormat("es-AR",{dateStyle:"full",timeZone:"UTC"});
  const monthName=new Intl.DateTimeFormat("es-AR",{month:"long",year:"numeric",timeZone:"UTC"});
  const monthShort=new Intl.DateTimeFormat("es-AR",{month:"short",timeZone:"UTC"});
  const capitalize=value=>value.charAt(0).toUpperCase()+value.slice(1);
  let active;

  function render(focusValue){
    const {input,cursor,showMonths}=active;
    const monthOnly=input.type==="month";
    const year=cursor.getUTCFullYear(), month=cursor.getUTCMonth();
    const today=todayISO().slice(0,showMonths?7:10);
    const periodLabel=showMonths?String(year):capitalize(monthName.format(cursor));
    title.textContent=monthOnly?"Elegir mes":"Elegir fecha";
    period.textContent=periodLabel;
    period.disabled=monthOnly;
    if(monthOnly){
      period.removeAttribute("aria-pressed");
      period.removeAttribute("aria-label");
    }else{
      period.setAttribute("aria-pressed",String(showMonths));
      period.setAttribute("aria-label",`${periodLabel}, ${showMonths?"mostrar días":"elegir mes y año"}`);
    }
    previous.setAttribute("aria-label",showMonths?"Año anterior":"Mes anterior");
    next.setAttribute("aria-label",showMonths?"Año siguiente":"Mes siguiente");
    previous.disabled=year===1&&(showMonths||month===0);
    next.disabled=year===9999&&(showMonths||month===11);
    todayButton.textContent=monthOnly?"Este mes":"Hoy";
    clearButton.hidden=!monthOnly;
    weekdays.hidden=showMonths;
    options.className=showMonths?"datePickerMonths":"datePickerDays";
    options.setAttribute("aria-label",showMonths?"Meses del año":"Días del mes");

    const count=showMonths?12:civilDate(year,month+1,0).getUTCDate();
    const buttons=Array.from({length:count},(_,index)=>{
      const date=showMonths?civilDate(year,index):civilDate(year,month,index+1);
      const value=date.toISOString().slice(0,showMonths?7:10);
      const selected=showMonths?input.value.startsWith(value):input.value===value;
      const button=document.createElement("button");
      button.className="datePickerOption";
      button.type="button";
      button.value=value;
      button.tabIndex=-1;
      button.textContent=showMonths?capitalize(monthShort.format(date)):String(index+1);
      button.setAttribute("aria-label",showMonths?monthName.format(date):dayName.format(date));
      button.setAttribute("aria-pressed",String(selected));
      if(value===today) button.setAttribute("aria-current","date");
      if(!showMonths&&index===0) button.style.gridColumnStart=(date.getUTCDay()+6)%7+1;
      return button;
    });
    const tabbable=buttons.find(button=>button.value===focusValue)||
      buttons.find(button=>button.getAttribute("aria-pressed")==="true")||
      buttons.find(button=>button.value===today)||buttons[0];
    tabbable.tabIndex=0;
    options.replaceChildren(...buttons);
    if(focusValue) tabbable.focus();
  }

  function select(value){
    chooseValue(active.input,value);
    dialog.close();
  }
  function movePeriod(direction){
    const {cursor,showMonths}=active;
    const year=cursor.getUTCFullYear(), month=cursor.getUTCMonth();
    active.cursor=showMonths?civilDate(year+direction,month):civilDate(year,month+direction);
    render();
  }
  previous.onclick=()=>movePeriod(-1);
  next.onclick=()=>movePeriod(1);
  period.onclick=()=>{
    active.showMonths=!active.showMonths;
    render();
  };
  todayButton.onclick=()=>select(todayISO().slice(0,active.input.type==="month"?7:10));
  clearButton.onclick=()=>select("");
  $("btnCloseDatePicker").onclick=()=>dialog.close();
  options.onclick=event=>{
    const button=event.target.closest(".datePickerOption");
    if(!button) return;
    if(!active.showMonths||active.input.type==="month"){
      select(button.value);
    }else{
      active.cursor=parseCivilDate(button.value);
      active.showMonths=false;
      render();
      options.querySelector('[tabindex="0"]').focus();
    }
  };
  options.onkeydown=event=>{
    const button=event.target.closest(".datePickerOption");
    if(!button) return;
    const step=active.showMonths?3:7;
    const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-step,ArrowDown:step}[event.key];
    if(!offset) return;
    event.preventDefault();
    const date=parseCivilDate(button.value);
    if(active.showMonths) date.setUTCMonth(date.getUTCMonth()+offset);
    else date.setUTCDate(date.getUTCDate()+offset);
    if(date.getUTCFullYear()<1||date.getUTCFullYear()>9999) return;
    active.cursor=date;
    render(date.toISOString().slice(0,active.showMonths?7:10));
  };
  dialog.addEventListener("close",()=>{
    if(dialog.open||!active) return;
    active.trigger.setAttribute("aria-expanded","false");
    active.trigger.focus();
    active=null;
  });

  for(const input of document.querySelectorAll("input[data-date-picker]")){
    const label=input.labels[0];
    if(!label) continue;
    const monthOnly=input.type==="month";
    const trigger=document.createElement("button"), value=document.createElement("span");
    trigger.type="button";
    trigger.className="datePickerTrigger";
    if(!label.id) label.id=`${input.id}Label`;
    value.id=`${input.id}ChoiceValue`;
    trigger.appendChild(value);
    trigger.setAttribute("aria-labelledby",`${label.id} ${value.id}`);
    trigger.setAttribute("aria-haspopup","dialog");
    trigger.setAttribute("aria-controls",dialog.id);
    trigger.setAttribute("aria-expanded","false");
    const sync=()=>{
      const date=input.value?parseCivilDate(input.value):null;
      value.textContent=date?monthOnly?capitalize(monthName.format(date)):dateValue.format(date):monthOnly?"Todos los meses":"Elegir fecha";
      trigger.disabled=input.disabled;
    };
    trigger.onclick=()=>{
      if(dialog.open) return;
      active?.trigger.setAttribute("aria-expanded","false");
      const date=parseCivilDate(input.value||todayISO());
      active={input,trigger,cursor:civilDate(date.getUTCFullYear(),date.getUTCMonth()),showMonths:monthOnly};
      render();
      dialog.showModal();
      trigger.setAttribute("aria-expanded","true");
      options.querySelector('[tabindex="0"]').focus();
    };
    mountChoice(input,label,trigger,sync,()=>trigger.focus());
    if(input.id==="manualRateDate") input.required=false;
  }
}

function initTimePicker(){
  const dialog=$("timePicker"), input=$("eventTime");
  if(typeof dialog?.showModal!=="function"||!input.labels.length) return;

  const label=input.labels[0], close=$("btnCloseTimePicker");
  const hour=$("timePickerHour"), minute=$("timePickerMinute"), status=$("timePickerStatus");
  const trigger=document.createElement("button"), value=document.createElement("span");
  trigger.type="button";
  trigger.className="timePickerTrigger";
  value.id="eventTimeChoiceValue";
  trigger.append(value);
  trigger.setAttribute("aria-labelledby",`${label.id} ${value.id}`);
  trigger.setAttribute("aria-haspopup","dialog");
  trigger.setAttribute("aria-controls",dialog.id);
  trigger.setAttribute("aria-expanded","false");

  function sync(){
    value.textContent=input.value?input.value.slice(0,5):"Sin hora";
    trigger.disabled=input.disabled;
  }
  function clearError(){
    status.textContent="";
    hour.removeAttribute("aria-invalid");
    minute.removeAttribute("aria-invalid");
  }
  function apply(selected){
    chooseValue(input,selected);
    dialog.close();
  }
  trigger.onclick=()=>{
    if(dialog.open) return;
    const [hours,minutes]=(input.value||getCurrentTime()).split(":");
    hour.value=hours;
    minute.value=minutes;
    clearError();
    dialog.showModal();
    trigger.setAttribute("aria-expanded","true");
    close.focus({preventScroll:true});
  };
  close.onclick=()=>dialog.close();
  $("timePickerNow").onclick=()=>apply(getCurrentTime());
  $("timePickerClear").onclick=()=>apply("");
  hour.oninput=clearError;
  minute.oninput=clearError;
  $("timePickerForm").onsubmit=event=>{
    event.preventDefault();
    const fields=[[hour,23],[minute,59]];
    for(const [field,max] of fields){
      if(!/^\d{1,2}$/.test(field.value)||Number(field.value)>max){
        field.setAttribute("aria-invalid","true");
        status.textContent=field===hour?"Ingresá una hora entre 0 y 23.":"Ingresá minutos entre 0 y 59.";
        field.focus();
        return;
      }
    }
    const selected=`${hour.value.padStart(2,"0")}:${minute.value.padStart(2,"0")}`;
    apply(input.value.startsWith(`${selected}:`)?input.value:selected);
  };
  dialog.addEventListener("close",()=>{
    if(dialog.open) return;
    trigger.setAttribute("aria-expanded","false");
    trigger.focus();
  });
  mountChoice(input,label,trigger,sync,()=>trigger.focus());
}

// Methods
function renderMethodsSelect(){
  const sel=$("method"), selected=sel.value;
  sel.innerHTML='<option value="">—</option>';
  methods.forEach(m=>{const o=document.createElement("option");o.value=m;o.textContent=m;sel.appendChild(o);});
  if(editingExpense?.method&&!methods.includes(editingExpense.method)){
    sel.add(new Option(editingExpense.method,editingExpense.method));
  }
  if(methods.includes(selected)||selected===editingExpense?.method) sel.value=selected;
  syncChoice(sel);
}
function methodIsUsed(name){return gastos.some(g=>(g.method||"")===name);}
function renderMethodsManager(){
  const ul=$("methodsList"); ul.innerHTML="";
  methods.forEach(m=>{
    const li=document.createElement("li"); li.className="item";
    const used=methodIsUsed(m);
    li.innerHTML=`<div class="itemTop"><div><strong>${escapeHtml(m)}</strong> ${used?'<span class="pill">usado</span>':""}</div>
      <div class="actions"><button class="ghost" data-delmethod="${escapeHtml(m)}" ${used?"disabled":""}>${used?"No se puede borrar":"Borrar"}</button></div></div>`;
    ul.appendChild(li);
  });
  ul.querySelectorAll("button[data-delmethod]").forEach(btn=>{
    btn.onclick=()=>commit(data=>{
      const name=btn.dataset.delmethod;
      if(data.gastos.some(g=>g.method===name)) throw new Error("Este método de pago está en uso.");
      data.methods=data.methods.filter(method=>method!==name);
    });
  });
}
async function addMethodFromUI(){
  const input=$("newMethod"); const name=(input.value||"").trim(); if(!name) return;
  if(await commit(data=>{
    if(data.methods.some(method=>method.toLowerCase()===name.toLowerCase())) throw new Error("Ese método ya existe.");
    data.methods.push(name);
    data.methods.sort((a,b)=>a.localeCompare(b,"es"));
  },"btnAddMethod")) input.value="";
}

// Gastos
function resetFormKeepPrefs(){
  $("amount").value=""; $("category").value=""; $("note").value="";
  setChoiceValue("method","");
  setChoiceValue("currency","ARS");
  setChoiceValue("date",todayISO()); applyDefaultRateType(); updatePreview();
}
function resetExpense(){
  expenseFormRevision++;
  editingExpense=null;
  $("rateType").disabled=false;
  clearExpenseSaved();
  $("btnCancelExpense").hidden=true;
  renderMethodsSelect();
  resetFormKeepPrefs();
}
function clearExpenseSaved(){
  clearTimeout(expenseSavedTimer);
  const button=$("btnSave");
  button.classList.remove("is-saved");
  button.textContent=editingExpense?"Actualizar gasto":"Guardar gasto";
}
function onExpenseInput(event){
  expenseFormRevision++;
  if($("btnSave").classList.contains("is-saved")) clearExpenseSaved();
  const date=$("date").value;
  if(event.target===$("date")&&date&&date<todayISO()&&editingExpense?.date!==date) requestHistoricalBlue();
  updatePreview();
}
function isManualQuote(quote){
  return quote?.fuente==="manual"||quote?.usado_tipo==="manual";
}
function frozenRateValue(frozen,type){
  return rateValue(frozen?.usado_tipo===type?frozen.usado_valor:frozen?.[`blue_${type}`]);
}
function expenseQuote(type, previous, date){
  if(previous?.date!==date) return datedExpenseQuote(date,type);
  const frozen=previous.frozen;
  if(isManualQuote(frozen)) return frozen;
  const historicalValue=frozenRateValue(frozen,type);
  if(historicalValue) return { ...frozen, usado_tipo:type, usado_valor:historicalValue };
  return null;
}
function availableQuote(type){
  const value=rateValue(rates?.[type]);
  const date=rateDateLabel(rates.fechaActualizacion)?rates.fechaActualizacion:rates.fetchedAt;
  if(!value||!rateDateLabel(date)) return null;
  return {
    blue_compra:rateValue(rates.compra),
    blue_venta:rateValue(rates.venta),
    fechaActualizacion:date,
    fuente:"dolarapi",
    usado_tipo:type,
    usado_valor:value
  };
}
async function onSave(){
  clearExpenseSaved();
  const date=$("date").value||todayISO(), currency=$("currency").value, amount=Number($("amount").value);
  const category=$("category").value.trim()||"Otros", method=$("method").value, note=$("note").value.trim();
  const rateType=$("rateType").value;
  if(!Number.isFinite(amount)||amount<=0){showToast("Poné un monto válido.","error");return;}
  const formRevision=expenseFormRevision;
  const previous=editingExpense;
  const keepLegacy=previous?.date===date&&previous.amount===amount&&previous.currency===currency&&
    !previous.frozen&&(previous.rateType||"venta")===rateType;
  const frozen=expenseQuote(rateType,previous,date);
  if(!frozen&&date<todayISO()&&previous?.date!==date&&historicalBlueRequest){
    showToast("Esperá a que termine la consulta de la cotización histórica.","info");
    return;
  }
  const amounts=keepLegacy?{ars:previous.ars,usd:previous.usd}:GastosFinance.convert(amount,currency,frozen);
  const now=new Date().toISOString();
  const gasto={...previous,id:previous?.id??crypto.randomUUID(),date,currency,amount,category,method,note,...amounts,frozen,rateType,
    createdAt:previous?.createdAt||now,updatedAt:now};
  if(!keepLegacy) delete gasto.conversionNeedsReview;
  if(await commit(data=>{
    if(method&&method!==previous?.method&&!data.methods.includes(method)) throw new Error("El método de pago ya no está disponible.");
    changeRecord(data,"gastos",previous,gasto);
  },"btnSave")){
    if(formRevision===expenseFormRevision){
      resetExpense();
      const button=$("btnSave");
      button.textContent="✓ Guardado";
      button.classList.add("is-saved");
      expenseSavedTimer=setTimeout(clearExpenseSaved,1200);
    }
    if(!previous){
      recentExpenseId=gasto.id;
      highlightRecentExpense();
    }
    showToast(isPending(gasto)?"Gasto guardado. Conversión pendiente.":"Gasto guardado ✅","success");
  }
}
function editGasto(id){
  const g=gastos.find(record=>record.id===id); if(!g) return;
  expenseFormRevision++;
  editingExpense=g; clearExpenseSaved();
  $("btnCancelExpense").hidden=false;
  renderMethodsSelect();
  setChoiceValue("date",g.date); $("amount").value=g.amount;
  $("category").value=g.category; $("note").value=g.note||"";
  setChoiceValue("currency",g.currency);
  setChoiceValue("method",g.method||"");
  const type=g.frozen?.usado_tipo==="compra"||((!g.frozen||isManualQuote(g.frozen))&&g.rateType==="compra")?"compra":"venta";
  $("rateType").disabled=isManualQuote(g.frozen);
  setChoiceValue("rateType",type);
  showView("add"); updatePreview();
}
function deleteGasto(id){
  const record=gastos.find(g=>g.id===id);
  if(!record) return;
  if(!confirm("¿Borrar este gasto?")) return;
  commit(data=>changeRecord(data,"gastos",record,null));
}

// Preview
function updatePreview(){
  const currency=$("currency").value, amount=Number($("amount").value||0);
  const date=$("date").value||todayISO(), typeSelector=$("rateType");
  const previous=editingExpense;
  const usesSavedDate=previous?.date===date;
  typeSelector.disabled=usesSavedDate&&isManualQuote(previous.frozen);
  const rateType=typeSelector.value, quote=expenseQuote(rateType,previous,date);
  const preview=$("preview"), rateDate=$("previewRateDate");
  rateDate.textContent="";
  if(!quote){
    if(usesSavedDate&&!isPending(previous)&&previous.amount===amount&&previous.currency===currency&&
      (previous.rateType||"venta")===rateType){
      const equivalent=currency==="ARS"?formatAmount("USD",previous.usd):formatAmount("ARS",previous.ars);
      preview.textContent=`Equivalente histórico: ${equivalent}`;
      return;
    }
    if(!usesSavedDate&&date<todayISO()&&historicalBlueRequest){
      preview.textContent="Buscando la cotización Blue para esta fecha…";
      return;
    }
    preview.textContent="Podés guardar el gasto en su moneda original. La conversión quedará pendiente.";
    if(!usesSavedDate&&date!==todayISO()){
      rateDate.textContent=date>todayISO()
        ?"La cotización de esa fecha todavía no está disponible."
        :"No se encontró una cotización histórica para esa fecha.";
    }
    return;
  }
  const used=quote.usado_valor;
  const labelType=isManualQuote(quote)?"tasa manual":rateType.toUpperCase();
  const hasAmount=Number.isFinite(amount)&&amount>0;
  if(hasAmount){
    const amounts=GastosFinance.convert(amount,currency,quote);
    const equivalent=currency==="ARS"?formatAmount("USD",amounts.usd):formatAmount("ARS",amounts.ars);
    preview.textContent=`Equivale a ${equivalent} usando ${labelType} ${fmtARS(used)}`;
  }else{
    preview.textContent=quote.fuente==="argentinadatos"?`Blue histórico ${labelType}: ${fmtARS(used)}`:"";
  }
  const label=rateDateLabel(quote.fechaActualizacion)||"fecha desconocida";
  if(quote.fuente==="argentinadatos"){
    rateDate.innerHTML=historicalBlueSource(quote,date);
    return;
  }
  if(!hasAmount) return;
  const source=isManualQuote(quote)?"Fecha de la tasa manual":usesSavedDate&&frozenRateValue(previous.frozen,rateType)
    ?"Cotización del gasto":ratesOnline?"Fecha de cotización":"Cotización guardada";
  rateDate.textContent=`${source}: ${label}`;
}

function historicalBlueSource(quote,date){
  const label=quote.fechaActualizacion===date?"Cotización del día":"Última cotización anterior";
  return `${label}: ${escapeHtml(rateDateLabel(quote.fechaActualizacion))} · ${BLUE_HISTORY_SOURCE}`;
}

function isPending(record){
  return record.ars==null||record.usd==null;
}

function expenseConversion(g,collection="gastos"){
  if(isPending(g)) return pendingConversion(g,collection,g.conversionNeedsReview);
  return `<div class="muted">${formatAmount("ARS",g.ars)} · ${formatAmount("USD",g.usd)} · ${quoteLabel(g.frozen)}</div>`;
}

function pendingConversion(record,target,needsReview,saleId=""){
  return `<div class="muted pendingConversion"><div>${needsReview?"Conversión por verificar":"Conversión pendiente"}</div>
    <button class="ghost" data-conversion="${target}" data-record="${escapeHtml(record.id)}" data-sale="${escapeHtml(saleId)}">Completar conversión</button></div>`;
}

function quoteLabel(quote){
  if(!quote) return "Tasa histórica sin detalle";
  const label=isManualQuote(quote)?"Tasa manual":`Blue ${escapeHtml(quote.usado_tipo||"")}`;
  const date=rateDateLabel(quote.fechaActualizacion)||"fecha desconocida";
  const source=quote.fuente==="argentinadatos"?` · ${BLUE_HISTORY_SOURCE}`:"";
  return `${label}: ${fmtARS(quote.usado_valor)} · ${escapeHtml(date)}${source}`;
}

function renderConversionOffer(draft){
  const {target,date,type}=draft;
  const candidate=target==="gastos"?datedExpenseQuote(date,type):availableQuote(type);
  draft.quote=rateDateLabel(candidate?.fechaActualizacion)?candidate:null;
  const description=$("conversionOffer");
  if(draft.quote){
    const older=draft.quote.fuente==="argentinadatos"&&draft.quote.fechaActualizacion!==date;
    description.innerHTML=`${older?"Última cotización anterior disponible: ":""}${quoteLabel(draft.quote)}`;
  }else{
    description.textContent=target==="gastos"&&date<todayISO()&&historicalBlueRequest
      ?"Buscando la cotización Blue para esta fecha…"
      :"Sin cotización disponible para este movimiento.";
  }
  $("btnUseAvailableQuote").hidden=!draft.quote;
}

function openConversion(target,id,saleId){
  const collections={gastos,ingresos,costo:rentabilidad,venta:rentabilidad};
  const record=collections[target]?.find(item=>item.id===id);
  if(!record) return;
  if(target==="ingresos"&&record.loteId){
    const lot=rentabilidad.find(item=>item.id===record.loteId);
    const sale=lot?.ventas.find(item=>item.id===record.ventaId);
    if(sale&&matchesIncome(sale,record)&&!sale.precioVentaFrozen) return openConversion("venta",lot.id,sale.id);
  }
  const sale=target==="venta"?record.ventas.find(item=>item.id===saleId):null;
  if(target==="venta"&&!sale) return;
  const amount=sale?sale.precioVenta:target==="costo"?record.costo:record.amount;
  const currency=sale?sale.precioVentaCurrency:target==="costo"?record.costoCurrency:record.currency;
  const date=sale?sale.fechaVenta:target==="costo"?record.fechaCompra:record.date;
  const type=target==="gastos"?(record.rateType||"venta"):"venta";
  const draft={target,record,sale,amount,currency,date,type,quote:null};
  conversionDraft=draft;
  $("conversionEntry").textContent=`${formatAmount(currency,amount)} · Movimiento del ${rateDateLabel(date)}`;
  const lookup=target==="gastos"&&date<todayISO()?requestHistoricalBlue():null;
  renderConversionOffer(draft);
  lookup?.then(()=>{
    if(conversionDraft===draft&&$("conversionDialog").open) renderConversionOffer(draft);
  });
  $("manualQuote").reset();
  syncChoice($("manualRateDate"));
  $("conversionStatus").textContent="";
  $("conversionDialog").showModal();
}

function submitManualQuote(event){
  event.preventDefault();
  if(!conversionDraft) return;
  const value=rateValue($("manualRate").value), date=$("manualRateDate").value;
  if(!value||!rateDateLabel(date)){
    $("conversionStatus").textContent="Ingresá una tasa mayor a cero y una fecha válida.";
    if(value&&!date) $("manualRateDateChoiceValue")?.parentElement.focus();
    return;
  }
  completeConversion({
    usado_tipo:conversionDraft.type,usado_valor:value,fechaActualizacion:date,fuente:"manual"
  },"btnUseManualQuote");
}

async function completeConversion(quote,trigger){
  if(!conversionDraft||!quote) return;
  const {target,record,sale,amount,currency}=conversionDraft;
  const converted=GastosFinance.convert(amount,currency,quote);
  if(isPending(converted)){
    $("conversionStatus").textContent="El monto convertido está fuera del rango admitido.";
    return;
  }
  const other=$(trigger==="btnUseManualQuote"?"btnUseAvailableQuote":"btnUseManualQuote");
  other.disabled=true;
  $("btnCancelConversion").disabled=true;
  try{
    const saved=await commit(data=>{
      if(target==="gastos"||target==="ingresos"){
        const next=normalizeRecord(target,{...record,...converted,frozen:quote,updatedAt:new Date().toISOString()});
        changeRecord(data,target,record,next);
      }else if(target==="costo"){
        changeLot(data,record,{costoFrozen:quote});
      }else{
        const ventas=record.ventas.map(item=>item===sale?{...item,precioVentaFrozen:quote}:item);
        changeLot(data,record,{ventas});
        const income=linkedIncome(data.ingresos,record,sale);
        if(income&&!income.frozen){
          Object.assign(income,converted,{frozen:quote});
          delete income.conversionNeedsReview;
        }
      }
    },trigger,"conversionStatus");
    if(saved){$("conversionDialog").close();showToast("Conversión guardada");}
  }finally{
    other.disabled=false;
    $("btnCancelConversion").disabled=false;
  }
}

function markPartialTotals(id, count){
  const note=$(id);
  note.hidden=!count;
  note.textContent=count===1?"Cálculo parcial: 1 gasto pendiente de conversión.":`Cálculo parcial: ${count} gastos pendientes de conversión.`;
}

// Historial
function highlightRecentExpense(){
  if(currentView!=="list"||!recentExpenseId) return;
  const row=$("list").querySelector(`[data-edit="${CSS.escape(recentExpenseId)}"]`)?.closest("li");
  if(!row) return;
  recentExpenseId=null;
  row.classList.add("is-recent-expense");
  setTimeout(()=>row.classList.remove("is-recent-expense"),1200);
}
function dayLabel(iso){
  const today=todayISO(), yesterday=parseCivilDate(today);
  yesterday.setUTCDate(yesterday.getUTCDate()-1);
  if(iso===today) return "Hoy";
  if(iso===yesterday.toISOString().slice(0,10)) return "Ayer";
  const text=parseCivilDate(iso).toLocaleDateString("es-AR",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"}).replace(",","");
  const label=text.charAt(0).toUpperCase()+text.slice(1);
  return iso.slice(0,4)===today.slice(0,4)?label:`${label} de ${Number(iso.slice(0,4))}`;
}
function monthLabel(month){
  return parseCivilDate(month).toLocaleDateString("es-AR",{month:"long",year:"numeric",timeZone:"UTC"});
}
// Los centavos van siempre con dos cifras: 0,50 y no 0,5.
function fmtMoney(amount){
  return Number.isInteger(amount)?fmtNum(amount):Number(amount).toLocaleString("es-AR",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function amountText(currency,amount){
  return Number.isFinite(amount)?`${currency} ${fmtMoney(amount)}`:"—";
}
function amountHtml(currency,amount){
  return Number.isFinite(amount)?`<small>${escapeHtml(currency)}</small> ${fmtMoney(amount)}`:"—";
}
// Suma solo lo que tiene conversión. Devuelve null si no hay ningún importe conocido.
function sumKnown(items,field){
  const known=items.filter(g=>g[field]!=null);
  return known.length?round2(known.reduce((sum,g)=>sum+Number(g[field]),0)):null;
}
function renderExpense(g,isOpen){
  const id=escapeHtml(g.id), other=g.currency==="ARS"?"USD":"ARS";
  const equivalent=g[other.toLowerCase()];
  const meta=[g.method,g.note].filter(Boolean).map(escapeHtml).join(" · ");
  return `<li class="item"><details class="expense${/\n/.test(g.note)||meta.length>40?" longMeta":""}" name="expense" data-id="${id}" ${isOpen?"open":""}>
    <summary>
      <strong class="expenseName">${escapeHtml(g.category)}</strong>
      <strong class="expenseAmount money">${amountHtml(g.currency,g.amount)}</strong>
      ${meta?`<span class="expenseMeta muted">${meta}</span>`:""}
      ${isPending(g)?'<span class="expenseEquivalent muted pendingConversion">Sin convertir</span>':`<span class="expenseEquivalent muted">${amountText(other,equivalent)}</span>`}
    </summary>
    <div class="expenseDetail">
      ${isPending(g)?expenseConversion(g):`<div class="muted">${quoteLabel(g.frozen)}</div>`}
      <div class="actions"><button class="ghost" data-edit="${id}">Editar</button><button class="ghost" data-del="${id}">Borrar</button></div>
    </div>
  </details></li>`;
}
function countText(count,singular,plural){
  return `${fmtNum(count)} ${count===1?singular:plural}`;
}
// Total en pesos, equivalente y aviso de pendientes. Lo usan Historial y Mes.
function fillTotal(prefix,items){
  const count=countText(items.length,"gasto","gastos"), usd=sumKnown(items,"usd");
  $(`${prefix}TotalAmount`).innerHTML=amountHtml("ARS",sumKnown(items,"ars"));
  $(`${prefix}TotalMeta`).textContent=usd===null?count:`Equivale a ${amountText("USD",usd)} · ${count}`;
  markPartialTotals(`${prefix}Pending`,items.filter(isPending).length);
}
function dayTotalText(items){
  const total=items.length>1?sumKnown(items,"ars"):null;
  return total===null?"":`${items.some(g=>g.ars==null)?"Parcial: ":""}${amountText("ARS",total)}`;
}
function bindExpenseActions(host){
  host.querySelectorAll("button[data-edit]").forEach(b=>b.onclick=()=>editGasto(b.getAttribute("data-edit")));
  host.querySelectorAll("button[data-del]").forEach(b=>b.onclick=()=>deleteGasto(b.getAttribute("data-del")));
}
function renderHistoryTotal(items,month,text){
  $("historyTotal").hidden=!items.length;
  $("btnClearDayFilter").hidden=!historyDayISO;
  if(!items.length) return;
  const day=historyDayISO&&dayLabel(historyDayISO);
  $("historyTotalLabel").textContent=text?"Total de la búsqueda"
    :day?`Gastos de ${day.charAt(0).toLowerCase()+day.slice(1)}`
    :month?`Gastos de ${monthLabel(month)}`:"Todos los gastos";
  fillTotal("history",items);
}
function renderHistoryEmpty(visible,month,text){
  $("listEmpty").hidden=visible;
  if(visible) return;
  const button=$("btnListEmpty");
  if(text){
    $("listEmptyText").textContent="Ningún gasto coincide con la búsqueda.";
    button.textContent="Borrar búsqueda";
    button.onclick=()=>{$("filterText").value="";renderList();$("filterText").focus();};
    return;
  }
  $("listEmptyText").textContent=!gastos.length?"Todavía no cargaste ningún gasto."
    :historyDayISO?"No hay gastos en este día."
    :`No hay gastos en ${monthLabel(month)}.`;
  button.textContent="Agregar gasto";
  button.onclick=()=>showView("add");
}
function renderList(){
  const month=$("filterMonth").value, text=($("filterText").value||"").toLowerCase().trim();
  const filtered=gastos.filter(g=>{
    const inMonth=month?(g.date&&g.date.startsWith(month)):true;
    const hay=`${g.category} ${g.method||""} ${g.note||""}`.toLowerCase();
    const okText=text?hay.includes(text):true;
    const inDay=historyDayISO?(g.date===historyDayISO):true;
    return inMonth&&okText&&inDay;
  });
  const host=$("list");
  const openId=host.querySelector("details[open]")?.dataset.id;
  // Dentro de cada día se conserva el orden de carga: primero el más nuevo.
  const days=new Map();
  for(const g of filtered){
    if(!days.has(g.date)) days.set(g.date,[]);
    days.get(g.date).push(g);
  }
  host.innerHTML=[...days].sort(([a],[b])=>b.localeCompare(a)).map(([date,items])=>{
    const total=dayTotalText(items);
    return `<section class="expenseDay">
      <h3><span>${escapeHtml(dayLabel(date))}</span>${total?`<span class="money">${total}</span>`:""}</h3>
      <ul class="list">${items.map(g=>renderExpense(g,g.id===openId)).join("")}</ul>
    </section>`;
  }).join("");
  bindExpenseActions(host);

  renderHistoryTotal(filtered,month,text);
  renderHistoryEmpty(!!filtered.length,month,text);
  highlightRecentExpense();
}

// Calendario
function addMonths(d,delta){return new Date(d.getFullYear(),d.getMonth()+delta,1);}
function monthKeyFromDate(d){const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,"0"); return `${y}-${m}`;}
function renderCalendar(){
  const mk=monthKeyFromDate(calCurrent);
  const title=calCurrent.toLocaleDateString("es-AR",{month:"long",year:"numeric"});
  const heading=$("calTitle"), label=title.charAt(0).toUpperCase()+title.slice(1);
  if(heading.textContent!==label){
    heading.textContent=label;
    if(currentView==="month"){
      clearTimeout(monthFlashTimer);
      heading.classList.remove("is-month-changed");
      void heading.offsetWidth;
      heading.classList.add("is-month-changed");
      monthFlashTimer=setTimeout(()=>heading.classList.remove("is-month-changed"),420);
    }
  }
  $("calToday").hidden=mk===todayISO().slice(0,7)&&calSelectedISO===todayISO();

  const y=calCurrent.getFullYear(), mo=calCurrent.getMonth();
  const first=new Date(y,mo,1), last=new Date(y,mo+1,0), dim=last.getDate();
  const mondayIndex=(first.getDay()+6)%7;

  const expensesByDay=new Map();
  for(const g of gastos){
    if(!g.date?.startsWith(mk)) continue;
    if(!expensesByDay.has(g.date)) expensesByDay.set(g.date,[]);
    expensesByDay.get(g.date).push(g);
  }
  const monthEvents=eventos.filter(e=>e.date?.startsWith(mk));
  $("calLegend").hidden=!monthEvents.length;

  let html=`<div class="calGrid calWeekdays" aria-hidden="true">${[..."LMMJVSD"].map(n=>`<span>${n}</span>`).join("")}</div><div class="calGrid">`;
  for(let day=1;day<=dim;day++){
    const iso=`${mk}-${String(day).padStart(2,"0")}`;
    const items=expensesByDay.get(iso)||[], ars=sumKnown(items,"ars");
    const events=monthEvents.filter(e=>e.date===iso).length;
    const label=[dayLabel(iso),
      items.length?countText(items.length,"gasto","gastos"):"sin gastos",
      ars===null?"":amountText("ARS",ars),
      items.some(g=>g.ars==null)?"falta convertir":"",
      events?countText(events,"evento","eventos"):""].filter(Boolean).join(", ");
    html+=`<button type="button" class="calDay" data-iso="${iso}" aria-label="${label}" aria-pressed="${iso===calSelectedISO}"
      ${iso===todayISO()?'aria-current="date"':""} ${day===1?`style="grid-column-start:${mondayIndex+1}"`:""}>
      <strong>${day}</strong>${items.length?`<span>${ars===null?"USD":fmtCompact(ars)+(items.some(g=>g.ars==null)?"+":"")}</span>`:""}${events?'<i class="dotEvent"></i>':""}
    </button>`;
  }
  const grid=$("calendarGrid");
  grid.innerHTML=html+"</div>";
  grid.querySelectorAll("button[data-iso]").forEach(btn=>{
    btn.onclick=()=>{
      calSelectedISO=btn.dataset.iso;
      grid.querySelectorAll("button[data-iso]").forEach(b=>b.setAttribute("aria-pressed",b===btn));
      $("calToday").hidden=calSelectedISO===todayISO();
      renderDayDetails();
    };
  });
}
// En la celda no entra el importe completo: 34.700 se muestra como 35k.
function fmtCompact(amount){
  if(amount<999.5) return fmtNum(Math.round(amount));
  const [divisor,unit]=amount<999500?[1e3,"k"]:[1e6,"M"], value=amount/divisor;
  return value.toLocaleString("es-AR",{maximumFractionDigits:value<9.95?1:0,useGrouping:false})+unit;
}
function showMonth(date){
  calCurrent=date;
  renderCalendar();
  renderMonth();
  renderDayDetails();
}
function renderDayDetails(){
  const iso=calSelectedISO, inMonth=iso.startsWith(monthKeyFromDate(calCurrent));
  const items=inMonth?gastos.filter(g=>g.date===iso):[];
  const dayEvents=inMonth?eventos.filter(e=>e.date===iso):[];
  const host=$("dayList"), openId=host.querySelector("details[open]")?.dataset.id;
  $("calSelected").textContent=inMonth?dayLabel(iso):"";
  $("dayTotal").textContent=dayTotalText(items);
  $("dayEmpty").hidden=items.length>0||dayEvents.length>0;
  $("dayEmpty").textContent=inMonth?"No hay gastos ni eventos en este día.":"Tocá un día para ver sus gastos.";
  host.innerHTML=items.map(g=>renderExpense(g,g.id===openId)).join("");
  bindExpenseActions(host);
  $("dayEventsList").innerHTML=dayEvents.map(e=>`<li class="item dayEvent"><span class="dotEvent" aria-hidden="true"></span>
    <strong>${escapeHtml(e.description)}</strong><span class="muted">${escapeHtml(e.time||"")}</span></li>`).join("");
  $("btnDayToHistory").hidden=!items.length;
}

// Resumen mes
function shareText(part,total){
  const share=total>0?part/total*100:0;
  if(share>0&&share<1) return "<1%";
  if(share>99&&share<100) return ">99%";
  return `${Math.round(share)}%`;
}
function renderBars(items){
  const groups=new Map();
  for(const g of items){
    const name=monthGroup==="method"?g.method||"Sin método":g.category||"Otros";
    if(!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(g);
  }
  const rows=[...groups].map(([name,list])=>({name,ars:sumKnown(list,"ars")})).sort((a,b)=>(b.ars??-1)-(a.ars??-1));
  const max=rows[0]?.ars||0, total=sumKnown(items,"ars")||0;
  const bars=list=>`<ul class="barList">${list.map(({name,ars})=>`<li>
    <strong>${escapeHtml(name)}</strong><span class="money">${ars===null?'<span class="pendingConversion">Sin convertir</span>':amountHtml("ARS",ars)}</span>
    ${ars===null?"":`<span class="bar" aria-hidden="true"><i style="width:${max?ars/max*100:0}%"></i></span><span class="muted money">${escapeHtml(shareText(ars,total))}</span>`}
  </li>`).join("")}</ul>`;
  // Con siete se muestran todas: no vale la pena esconder una sola.
  const visible=rows.length>7?6:rows.length, rest=rows.slice(visible);
  $("monthBars").innerHTML=bars(rows.slice(0,visible))
    +(rest.length?`<details class="moreBars"><summary>Ver ${rest.length} más</summary>${bars(rest)}</details>`:"");
}
function renderMonth(){
  const mk=monthKeyFromDate(calCurrent);
  const items=gastos.filter(g=>g.date?.startsWith(mk));
  $("monthTotal").hidden=$("monthBreakdown").hidden=!items.length;
  $("monthEmpty").hidden=items.length>0;
  $("monthEmptyText").textContent=`No hay gastos en ${monthLabel(mk)}.`;
  fillTotal("month",items);
  document.querySelectorAll("[data-month-group]").forEach(button=>button.setAttribute("aria-pressed",button.dataset.monthGroup===monthGroup));
  renderBars(items);
  renderMonthlySummary("monthSummary",mk);
}

// Export CSV
function exportCSV(){
  if(!gastos.length){showToast("No hay gastos para exportar.","error");return;}
  const headers=["id","fecha","categoria","metodo","moneda","monto","ars","usd","rate_tipo","rate_valor","blue_compra","blue_venta","fechaActualizacion","nota","createdAt","updatedAt","rate_fuente"];
  const rows=gastos.map(g=>[g.id,g.date,g.category||"",g.method||"",g.currency,g.amount,g.ars??"",g.usd??"",g.frozen?.usado_tipo||g.rateType||"",g.frozen?.usado_valor||"",g.frozen?.blue_compra||"",g.frozen?.blue_venta||"",g.frozen?.fechaActualizacion||"",String(g.note||"").replaceAll("\n"," ").trim(),g.createdAt||"",g.updatedAt||"",g.frozen?.fuente||""]);
  const csv=[headers,...rows].map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(",")).join("\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob); const a=document.createElement("a");
  a.href=url; a.download=`gastos_${new Date().toISOString().slice(0,10)}.csv`; a.click(); URL.revokeObjectURL(url);
}

// Categorías
function renderCatDatalist(){
  const set=new Set(["Comida","Transporte","Servicios","Suscripciones","Salud","Compras","Salidas","Antojos","Otros"]);
  for(const g of gastos) if(g.category) set.add(g.category);
  const dl=$("catList"); dl.innerHTML=""; [...set].sort().forEach(c=>{const o=document.createElement("option"); o.value=c; dl.appendChild(o);});
}


// EVENTOS
async function onSaveEvent(){
  const d=$("eventDate").value||todayISO(),t=$("eventTime").value||"",desc=$("eventDescription").value.trim();
  if(!desc){showToast("Escribí una descripción","error");return;}
  const previous=editingEvent;
  const record={...previous,id:previous?.id??crypto.randomUUID(),date:d,time:t,description:desc};
  if(await commit(data=>changeRecord(data,"eventos",previous,record),"btnSaveEvent")){
    resetEvent();
    showToast("Evento guardado ✅");
  }
}
function renderEventsList(){
  const m=$("filterEventMonth").value,ul=$("eventsList");ul.innerHTML="";
  eventos.filter(e=>!m||e.date.startsWith(m)).forEach(e=>{
    const li=document.createElement("li");li.className="item";
    li.innerHTML=`<div class="itemTop"><div><strong>${escapeHtml(e.description)}</strong><div class="muted">${escapeHtml(e.date)} ${escapeHtml(e.time||"")}</div></div><div class="actions"><button class="ghost" data-editevent="${escapeHtml(e.id)}">Editar</button><button class="ghost" data-delevent="${escapeHtml(e.id)}">Borrar</button></div></div>`;
    ul.appendChild(li);
  });
  ul.querySelectorAll("button[data-editevent]").forEach(b=>b.onclick=()=>editEvento(b.getAttribute("data-editevent")));
  ul.querySelectorAll("button[data-delevent]").forEach(b=>b.onclick=()=>deleteEvento(b.getAttribute("data-delevent")));
}
function editEvento(id){
  const e=eventos.find(x=>x.id===id);if(!e)return;
  editingEvent=e;
  setChoiceValue("eventDate",e.date);setChoiceValue("eventTime",e.time||"");$("eventDescription").value=e.description;
  $("btnSaveEvent").textContent="Actualizar evento";
  $("btnCancelEvent").hidden=false;
  $("eventDescription").focus();
}
function resetEvent(cancelled=false){
  editingEvent=null;
  if(cancelled){
    setChoiceValue("eventDate",todayISO());
    setChoiceValue("eventTime",getCurrentTime());
  }
  $("eventDescription").value="";
  $("btnSaveEvent").textContent="Guardar evento";
  $("btnCancelEvent").hidden=true;
}
function deleteEvento(id){
  const record=eventos.find(e=>e.id===id);
  if(record&&confirm("¿Borrar este evento?")) commit(data=>changeRecord(data,"eventos",record,null));
}


// INGRESOS
async function onSaveIngreso(){
  const d=$("ingresoDate").value||todayISO(),currency=$("ingresoCurrency").value||"ARS",amt=Number($("ingresoAmount").value),desc=$("ingresoDesc").value.trim();
  if(!Number.isFinite(amt)||amt<=0){showToast("Monto inválido","error");return;}
  const previous=editingIncome;
  const frozen=previous?previous.frozen:availableQuote("venta");
  const sameAmount=previous?.amount===amt&&previous.currency===currency;
  const amounts=sameAmount?{ars:previous.ars,usd:previous.usd}:GastosFinance.convert(amt,currency,frozen);
  const record={...previous,id:previous?.id??crypto.randomUUID(),date:d,amount:amt,currency,...amounts,frozen,description:desc};
  if(previous?.ventaId&&(!sameAmount||previous.date!==d||previous.description!==desc)){
    if(!confirm("Este ingreso quedará separado de la venta original. La venta y el stock se conservan. ¿Guardar cambios?")) return;
    delete record.loteId;
    delete record.ventaId;
  }
  if(await commit(data=>changeRecord(data,"ingresos",previous,record),"btnSaveIngreso")){
    resetIncome();
    showToast(isPending(record)?"Ingreso guardado. Conversión pendiente.":"Ingreso guardado ✅");
  }
}
function renderIngresosList(){
  const m=$("filterIngresoMonth").value,ul=$("ingresosList");ul.innerHTML="";
  ingresos.filter(i=>!m||i.date.startsWith(m)).forEach(i=>{
    const li=document.createElement("li");li.className="item";
    const montoTxt=formatAmount(i.currency,i.amount);
    li.innerHTML=`<div class="itemTop"><div><strong>${escapeHtml(i.description||"Ingreso")}</strong><div class="muted">${escapeHtml(i.date)} • ${montoTxt}</div>
      ${expenseConversion(i,"ingresos")}</div><div class="actions"><button class="ghost" data-editingreso="${escapeHtml(i.id)}">Editar</button><button class="ghost" data-delingreso="${escapeHtml(i.id)}">Borrar</button></div></div>`;
    ul.appendChild(li);
  });
  ul.querySelectorAll("button[data-editingreso]").forEach(b=>b.onclick=()=>editIngreso(b.getAttribute("data-editingreso")));
  ul.querySelectorAll("button[data-delingreso]").forEach(b=>b.onclick=()=>deleteIngreso(b.getAttribute("data-delingreso")));
}
function editIngreso(id){
  const ing=ingresos.find(x=>x.id===id);if(!ing)return;
  editingIncome=ing;
  setChoiceValue("ingresoDate",ing.date);$("ingresoAmount").value=ing.amount;$("ingresoDesc").value=ing.description;
  setChoiceValue("ingresoCurrency",ing.currency||"ARS");
  $("btnSaveIngreso").textContent="Actualizar ingreso";
  $("btnCancelIngreso").hidden=false;
  $("ingresoDesc").focus();
}
function resetIncome(cancelled=false){
  editingIncome=null;
  if(cancelled){
    setChoiceValue("ingresoDate",todayISO());
    setChoiceValue("ingresoCurrency","ARS");
  }
  $("ingresoAmount").value="";
  $("ingresoDesc").value="";
  $("btnSaveIngreso").textContent="Guardar ingreso";
  $("btnCancelIngreso").hidden=true;
}
function deleteIngreso(id){
  const record=ingresos.find(i=>i.id===id);
  const message=record?.ventaId?"¿Borrar solo el ingreso? La venta y el stock se conservan.":"¿Borrar este ingreso?";
  if(record&&confirm(message)) commit(data=>changeRecord(data,"ingresos",record,null));
}
function renderIncomeBalances(){
  const today=todayISO(), summary=$("accumulatedSummary");
  const cards=summaryCards(GastosFinance.accumulated(gastos,ingresos,today));
  if(summary.innerHTML!==cards) summary.innerHTML=cards;
  const anchors=snapshot.data.availableMoney;
  const amounts=GastosFinance.availableMoney(gastos,ingresos,anchors,today);
  for(const currency of ["ARS","USD"]){
    const anchor=anchors[currency], amount=amounts[currency];
    const output=$(`available${currency}`);
    const text=formatAmount(currency,amount);
    if(output.textContent!==text) output.textContent=text;
    output.className=financialClass(amount);
    $(`available${currency}Date`).textContent=anchor?`Ajustado el ${rateDateLabel(anchor.date)}`:"Sin cargar";
    const action=$(`btnAvailable${currency}`);
    action.textContent=anchor?"Ajustar saldo":"Cargar saldo";
    action.setAttribute("aria-label",`${action.textContent} en ${currency==="ARS"?"pesos":"dólares"}`);
  }
}
function clearAvailableError(){
  $("availableMoneyStatus").textContent="";
  $("availableMoneyInput").removeAttribute("aria-invalid");
}
function openAvailableMoney(currency){
  const dialog=$("availableMoneyDialog");
  if(dialog.open) return;
  const anchors=snapshot.data.availableMoney;
  const amount=GastosFinance.availableMoney(gastos,ingresos,anchors,todayISO())[currency];
  const input=$("availableMoneyInput");
  availableDraft={currency,previous:anchors[currency]};
  $("availableMoneyInputLabel").textContent=`Saldo actual en ${currency}`;
  input.value=Number.isFinite(amount)?String(amount).replace(".",","):"";
  clearAvailableError();
  dialog.showModal();
  input.select();
}
function parseAvailableAmount(value){
  const raw=value.trim();
  let normalized;
  if(/^-?\d+(?:[.,]\d{1,2})?$/.test(raw)) normalized=raw.replace(",",".");
  else if(/^-?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(raw)) normalized=raw.replaceAll(".","").replace(",",".");
  else return null;
  const amount=Number(normalized), cents=Math.round(amount*100);
  return Number.isSafeInteger(cents)&&cents/100===amount?cents/100:null;
}
async function saveAvailableMoney(event){
  event.preventDefault();
  const draft=availableDraft;
  if(!draft||$("btnSaveAvailableMoney").disabled) return;
  const input=$("availableMoneyInput"), amount=parseAvailableAmount(input.value);
  if(amount===null){
    $("availableMoneyStatus").textContent="Ingresá un importe con hasta dos decimales.";
    input.setAttribute("aria-invalid","true");
    input.focus();
    return;
  }
  const {currency,previous}=draft, cancel=$("btnCancelAvailableMoney");
  const date=todayISO();
  cancel.disabled=true;
  try{
    const saved=await commit(data=>{
      if(JSON.stringify(data.availableMoney[currency])!==JSON.stringify(previous)){
        throw new Error("Este saldo cambió en otra pestaña. Cerrá el ajuste y volvé a abrirlo.");
      }
      const recorded=GastosFinance.balanceOnDate(data.gastos,data.ingresos,currency,date);
      if(!Number.isFinite(recorded)) throw new Error("No se pudo calcular el saldo de los movimientos de hoy.");
      data.availableMoney[currency]={date,amount,recorded};
    },"btnSaveAvailableMoney","availableMoneyStatus");
    if(saved){
      $("availableMoneyDialog").close();
      showToast("Dinero disponible actualizado");
    }
  }finally{ cancel.disabled=false; }
}
function renderBalance(){
  const m=$("filterIngresoMonth").value||monthISO(new Date());
  renderMonthlySummary("incomeSummary",m);
}
function renderMonthlySummary(id,month){
  const host=$(id);
  if(!host.firstElementChild){
    host.innerHTML=`<div class="monthlyRows" aria-label="Importes en moneda original"></div>
      <details><summary>Equivalentes con cotizaciones guardadas</summary><div class="monthlyRows"></div></details>`;
  }
  const { original,equivalent }=GastosFinance.monthly(gastos,ingresos,month);
  const outputs=[[host.firstElementChild,original],[host.querySelector("details .monthlyRows"),equivalent]];
  for(const [node,totals] of outputs){
    const cards=summaryCards(totals);
    if(node.innerHTML!==cards) node.innerHTML=cards;
  }
}
function financialClass(value){
  if(!Number.isFinite(value)||value===0) return "";
  return value>0?"financial-positive":"financial-negative";
}
function summaryCards(totals){
  return Object.entries(totals).map(([currency,row])=>{
    const pending=(row.pendingIncome||0)+(row.pendingExpenses||0);
    const income=row.pendingIncome&&!row.knownIncome?null:row.income;
    const expenses=row.pendingExpenses&&!row.knownExpenses?null:row.expenses;
    const balance=pending&&!row.knownIncome&&!row.knownExpenses?null:row.balance;
    return `<section aria-label="${currency}">
      <h3>${currency}</h3><dl>
        <div><dt>${row.pendingIncome?"Ingresos parciales":"Ingresos"}</dt><dd class="${!row.pendingIncome&&income>0?"financial-income":""}">${formatAmount(currency,income)}</dd></div>
        <div><dt>${row.pendingExpenses?"Gastos parciales":"Gastos"}</dt><dd>${formatAmount(currency,expenses)}</dd></div>
        <div><dt>${pending?"Saldo parcial":"Saldo"}</dt><dd class="${pending?"":financialClass(balance)}">${formatAmount(currency,balance)}</dd></div>
      </dl>${pending?`<p class="muted pendingConversion">${pending} ${pending===1?"conversión pendiente":"conversiones pendientes"} · ${row.pendingIncome} en ingresos y ${row.pendingExpenses} en gastos</p>`:""}</section>`;
  }).join("");
}
function getCurrentTime(){const d=new Date();return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;}

// RENTABILIDAD (reventa)
function soldUnits(lot){
  return lot.ventas.reduce((sum,sale)=>sum+sale.cantidad,0);
}
function stock(lot){
  return lot.cantidad-soldUnits(lot);
}
function changeLot(data,previous,changes){
  const next=GastosFinance.normalizeLot({...previous,...changes});
  // Puede quedar igual que antes, pero nunca detallar más unidades de las que hay.
  const loose=GastosFinance.variantStock(next).sinDetallar;
  if(loose<0&&loose<GastosFinance.variantStock(previous).sinDetallar){
    throw new Error("No quedan tantas unidades de ese color y talle.");
  }
  changeRecord(data,"rentabilidad",previous,next);
}

function openProductPhotos(lot){
  photoDraft=lot;
  $("photoName").textContent=lot.nombre;
  $("photoStatus").textContent="";
  editProductPhotos.reset(lot.fotos);
  $("photoDialog").showModal();
}

async function saveProductPhotos(){
  if(!photoDraft||$("btnSavePhotos").disabled) return;
  const lot=photoDraft;
  const fotos=editProductPhotos.photos;
  const original=lot.fotos??[];
  const unchanged=fotos.length===original.length&&fotos.every((photo,i)=>photo.id===original[i].id);
  if(unchanged){
    $("photoDialog").close();
    return;
  }
  editProductPhotos.locked=true;
  $("btnCancelPhotos").disabled=true;
  const saved=await commit(data=>changeLot(data,lot,{fotos}),"btnSavePhotos","photoStatus");
  $("btnCancelPhotos").disabled=false;
  editProductPhotos.locked=false;
  if(saved){
    $("photoDialog").close();
    showToast("Fotos actualizadas");
  }
}

function openSaleDetails(lot,sale){
  saleDetailsDraft={lot,sale};
  $("editSaleName").textContent=lot.nombre;
  $("editSaleInfo").textContent=rateDateLabel(sale.fechaVenta)+" · "+formatAmount(sale.precioVentaCurrency,sale.precioVenta);
  $("editSaleStatus").textContent="";
  editSaleDetails.reset(lot,sale);
  $("editSaleDialog").showModal();
}

async function saveSaleDetails(){
  if(!saleDetailsDraft||$("btnSaveSaleDetails").disabled) return;
  const {lot,sale}=saleDetailsDraft;
  const details=editSaleDetails.read();
  const {color,talle,foto,...original}=sale;
  if(color===details.color&&talle===details.talle&&foto?.id===details.foto?.id){
    $("editSaleDialog").close();
    return;
  }
  const ventas=lot.ventas.map(entry=>entry===sale ? {...original,...details} : entry);
  $("btnCancelSaleDetails").disabled=true;
  const saved=await commit(data=>changeLot(data,lot,{ventas}),"btnSaveSaleDetails","editSaleStatus");
  $("btnCancelSaleDetails").disabled=false;
  if(saved){
    $("editSaleDialog").close();
    showToast("Detalle de la venta actualizado");
  }
}

function openVariants(lot){
  variantsDraft=lot;
  $("variantsName").textContent=lot.nombre;
  $("variantsError").textContent="";
  const left=stock(lot);
  $("variantsHint").textContent=lot.ventas.length
    ?`Cargá lo que tenés ahora: ${left===1?"queda 1 unidad":`quedan ${left} unidades`}. Lo vendido no se cuenta.`
    :`Repartí ${left===1?"la unidad":`las ${left} unidades`} del lote.`;
  editVariants.limit=left;
  editVariants.reset(lot);
  $("variantsDialog").showModal();
}
async function saveVariants(event){
  event.preventDefault();
  const lot=variantsDraft;
  if(!lot||$("btnSaveVariants").disabled) return;
  const {items,total,photos,error}=editVariants.read();
  if(error||(!total&&!lot.variantes)){
    $("variantsError").textContent=error||"Poné al menos un color o talle con su cantidad.";
    return;
  }
  if(!total&&!confirm("¿Quitar los colores, talles y fotos por color de este producto? Las unidades y las ventas se mantienen.")) return;
  const variantes=total?GastosFinance.variantsFromStock(items,lot.ventas):undefined;
  const fotosColor=total&&photos.length?photos:undefined;
  if(await commit(data=>changeLot(data,lot,{variantes,fotosColor}),"btnSaveVariants","variantsError")){
    $("variantsDialog").close();
    showToast("Colores y talles guardados");
  }
}

function editColorPhoto(lot,color){
  // La miniatura confirma el guardado. Un aviso taparía los demás colores.
  const original=GastosVariants.colorPhoto(lot,color), photos=lot.fotosColor??[];
  GastosPhotos.chooseColorPhoto({color,photos:lot.fotos,original,onSelect(foto){
    if(foto===original) return;
    const next=original?photos.map(entry=>entry.foto===original?{...entry,foto}:entry).filter(entry=>entry.foto)
      :[...photos,{color,foto}];
    commit(data=>changeLot(data,lot,{fotosColor:next.length?next:undefined}));
  }});
}

function validQuantity(n){
  return Number.isSafeInteger(n)&&n>0;
}
function purchaseCosts(lot,sold=0){
  const columns=[lot];
  if(lot.cantidad>1) columns.push(GastosFinance.lotShare(lot,1,sold));
  const row=(label,amount)=>`<tr><th scope="row">${label}</th>${
    columns.map(part=>`<td>${escapeHtml(amount(part))}</td>`).join("")
  }</tr>`;
  const total=part=>Number.isFinite(part.costoArs)
    ?formatAmount("ARS",round2(part.costoArs+(part.gastosLogisticos??0)))
    :"Falta cotización";
  return `<table class="rentCosts" aria-label="Costos de compra">
    <thead><tr><th scope="col">Costos</th>
      ${lot.cantidad>1?`<th scope="col">Lote de ${fmtNum(lot.cantidad)}</th><th scope="col">Por unidad</th>`:'<th scope="col">1 unidad</th>'}
    </tr></thead>
    <tbody>
      ${row("Mercadería",part=>formatAmount(lot.costoCurrency,part.costo))}
      ${row("Logística",part=>formatAmount("ARS",part.gastosLogisticos??0))}
    </tbody>
    <tfoot>${row("Total",total)}</tfoot>
  </table>`;
}
function purchaseFields(){
  return {
    cantidad:$("rentCantidad").valueAsNumber,
    costo:$("rentCosto").valueAsNumber,
    costoCurrency:$("rentCostoCurrency").value,
    gastosLogisticos:$("rentGastos").valueAsNumber||0
  };
}
function previewPurchase(){
  const fields=purchaseFields();
  newVariants.limit=fields.cantidad;
  $("rentUnitPreview").innerHTML=validQuantity(fields.cantidad)&&fields.costo>0&&fields.gastosLogisticos>=0
    ?purchaseCosts(GastosFinance.normalizeLot({...fields,costoFrozen:availableQuote("venta"),ventas:[]}))
    :"El costo y la logística se reparten entre todas las unidades.";
}
async function onSaveRent(){
  if($("btnSaveRent").disabled) return;
  const nombre=$("rentNombre").value.trim(), fechaCompra=$("rentFechaCompra").value||todayISO();
  const fields=purchaseFields();
  if(!nombre){showToast("Escribí el nombre del producto","error");return;}
  if(!validQuantity(fields.cantidad)){showToast("Poné una cantidad entera mayor a cero","error");return;}
  if(!($("rentCosto").validity.valid&&fields.costo>0)){showToast("Poné un costo total válido","error");return;}
  if(!$("rentGastos").validity.valid){showToast("Poné un gasto logístico válido","error");return;}
  const item=GastosFinance.normalizeLot({
    id:crypto.randomUUID(),nombre,fechaCompra,...fields,costoFrozen:availableQuote("venta"),ventas:[]
  });
  const detail=newVariants.read();
  if(detail.error){$("rentVariantsBox").open=true;showToast(detail.error,"error");return;}
  if(detail.total) item.variantes=GastosFinance.variantsFromStock(detail.items,[]);
  if(detail.photos.length) item.fotosColor=detail.photos;
  const fotos=newProductPhotos.photos;
  if(fotos.length) item.fotos=fotos;
  newProductPhotos.locked=true;
  const saved=await commit(data=>changeRecord(data,"rentabilidad",null,item),"btnSaveRent");
  newProductPhotos.locked=false;
  if(saved){
    newProductPhotos.reset();
    newVariants.reset();
    $("rentVariantsBox").open=false;
    $("rentNombre").value="";$("rentCosto").value="";$("rentGastos").value="";$("rentCantidad").value="1";
    previewPurchase();
    $("rentNew").open=false;
    showToast("Producto guardado ✅");
  }
}

// La cantidad inicial solo se ajusta antes de vender para no alterar ganancias anteriores.
function adjustQuantity(lot){
  if(!lot||lot.ventas.length) return;
  quantityDraft=lot;
  $("rentQuantityName").textContent=lot.nombre;
  $("rentQuantityInput").value=lot.cantidad;
  previewQuantity();
  $("rentQuantityDialog").showModal();
  $("rentQuantityInput").select();
}
function previewQuantity(){
  const cantidad=$("rentQuantityInput").valueAsNumber;
  $("rentQuantityStatus").textContent="";
  $("rentQuantityPreview").innerHTML=validQuantity(cantidad)?purchaseCosts({...quantityDraft,cantidad}):"";
}
async function saveQuantity(event){
  event.preventDefault();
  const previous=quantityDraft, cantidad=$("rentQuantityInput").valueAsNumber;
  if(!previous||previous.ventas.length) return;
  if(!validQuantity(cantidad)){
    $("rentQuantityStatus").textContent="Poné una cantidad entera mayor a cero.";
    return;
  }
  const detailed=(previous.variantes??[]).reduce((sum,variant)=>sum+variant.cantidad,0);
  if(cantidad<detailed){
    $("rentQuantityStatus").textContent=`Hay ${detailed} unidades cargadas por color y talle. Corregilas primero en «Colores y talles».`;
    return;
  }
  if(await commit(data=>changeLot(data,previous,{cantidad}),"btnSaveQuantity","rentQuantityStatus")){
    if(sellingItem===previous){
      sellingItem=rentabilidad.find(lot=>lot.id===previous.id);
      newSaleDetails.reset(sellingItem,newSaleDetails.read());
      previewSale();
    }
    $("rentQuantityDialog").close();
  }
}

function openSaleLink(){
  const prefix="#venta?";
  if(!location.hash.startsWith(prefix)) return;
  const params=new URLSearchParams(location.hash.slice(prefix.length));
  history.replaceState(history.state,"",location.pathname+location.search);
  if(document.querySelector("dialog[open]")) return;
  showView("rentabilidad");
  window.scrollTo(0,0);
  try{
    const draft=GastosFinance.saleDraft(Object.fromEntries(params),rentabilidad,ingresos);
    startVenta(draft.lot,draft);
  }catch(error){
    $("rentDraftStatus").textContent=error.message+" No se guardó ningún cambio.";
    $("rentDraftStatus").hidden=false;
  }
}
function startVenta(lot,draft=null){
  if(!stock(lot)) return;
  sellingItem=lot;
  saleSource=draft?.original??null;
  $("rentDraftStatus").hidden=true;
  $("rentDraftNotice").hidden=!draft;
  $("rentDraftNotice").textContent=saleSource&&saleSource.cantidad!==lot.cantidad
    ?`Al confirmar, la cantidad comprada pasará de ${saleSource.cantidad} a ${lot.cantidad} y se descontará la venta.`
    :"Revisá los datos del enlace antes de confirmar la venta.";
  $("rentVentaNombre").textContent=lot.nombre;
  newSaleDetails.reset(lot);
  $("btnVentaAdjust").hidden=!!draft||!!lot.ventas.length;
  setChoiceValue("rentFechaVenta",draft?.date??todayISO());
  setChoiceValue("rentVentaCurrency","ARS");
  $("rentVentaCantidad").value="1";
  $("rentPrecioVenta").value=draft?.price??"";
  $("rentVentaDesc").value=draft?.description??"";
  $("rentVentaIngreso").checked=draft?.addIncome??false;
  previewSale();
  $("rentVentaPanel").showModal();
}
function matchesIncome(sale,income){
  return income.amount===sale.precioVenta&&income.currency===sale.precioVentaCurrency&&income.date===sale.fechaVenta;
}
function linkedIncome(list,lot,sale){
  return list.find(i=>i.loteId===lot.id&&i.ventaId===sale.id&&matchesIncome(sale,i));
}
function saleFields(){
  const cantidad=$("rentVentaCantidad").valueAsNumber;
  const price=$("rentPrecioVenta").valueAsNumber;
  const cents=Math.round(price*100);
  const validPrice=price>0&&cents/100===price&&Number.isSafeInteger(cents*cantidad);
  return {
    cantidad,fechaVenta:$("rentFechaVenta").value||todayISO(),
    precioVentaCurrency:$("rentVentaCurrency").value,
    precioVenta:validPrice?cents*cantidad/100:null,
    precioVentaFrozen:availableQuote("venta"),
    descripcion:$("rentVentaDesc").value.trim()
  };
}
function previewSale(){
  const lot=sellingItem;
  if(!lot) return;
  const sale=saleFields(), left=stock(lot), picked=newSaleDetails.picked;
  const available=Math.min(left,newSaleDetails.available??left);
  $("rentVentaCantidad").max=available;
  $("rentVentaStock").textContent=(available===1?"1 unidad disponible":available+" unidades disponibles")
    +(picked?` de ${GastosVariants.describe(picked)}`:"");
  $("rentSingleHint").hidden=lot.cantidad!==1;
  $("rentVentaStatus").textContent="";
  const duplicate=ingresos.some(i=>matchesIncome(sale,i));
  $("rentIngresoHint").textContent=duplicate
    ?"Ya hay un ingreso de ese monto y fecha. Revisá si es el mismo antes de sumarlo."
    :"Dejalo sin marcar si ya cargaste el ingreso.";
  $("rentIngresoHint").classList.toggle("pendingConversion",duplicate);
  const box=$("rentVentaPreview");
  if(!validQuantity(sale.cantidad)||sale.cantidad>available){
    box.textContent="Elegí una cantidad entera entre 1 y "+available+".";
    return;
  }
  const part=GastosFinance.lotShare(lot,sale.cantidad,soldUnits(lot));
  const {ars}=GastosFinance.convert(sale.precioVenta,sale.precioVentaCurrency,sale.precioVentaFrozen);
  const {gananciaNetaArs:gain}=GastosFinance.profit(part.costoArs,ars,part.gastosLogisticos);
  const pending=sale.precioVenta&&gain===null;
  box.innerHTML=`<div>Total a cobrar <strong>${formatAmount(sale.precioVentaCurrency,sale.precioVenta)}</strong></div>
    <div>Costo <span>${formatAmount(lot.costoCurrency,part.costo)}</span></div>
    <div>Logística <span>${formatAmount("ARS",part.gastosLogisticos)}</span></div>
    <div>Stock restante <span>${left-sale.cantidad}</span></div>
    <div>Ganancia <span class="${financialClass(gain)}">${pending?"Falta cotización":formatAmount("ARS",gain)}</span></div>`;
}
async function onConfirmVenta(){
  const lot=sellingItem, previous=saleSource??lot;
  if(!lot) return;
  const sale={...saleFields(),...newSaleDetails.read(),id:crypto.randomUUID()};
  const status=$("rentVentaStatus");
  if(newSaleDetails.missing){
    status.textContent="Elegí qué color y talle vendiste.";
    return;
  }
  const available=newSaleDetails.available;
  if(available!==null&&sale.cantidad>available){
    status.textContent=`${available===1?"Queda 1 unidad":`Quedan ${available} unidades`} de esa opción. Si vendiste varios colores o talles, registrá una venta por cada uno.`;
    return;
  }
  if(!validQuantity(sale.cantidad)||sale.cantidad>stock(lot)){
    status.textContent="Revisá la cantidad y el stock disponible.";
    return;
  }
  if(!sale.precioVenta){
    status.textContent="Poné un precio por unidad mayor a cero con hasta dos decimales.";
    return;
  }
  if(sale.fechaVenta<previous.fechaCompra){
    status.textContent="La fecha de venta es anterior a la compra.";
    return;
  }
  const addIncome=$("rentVentaIngreso").checked;
  const duplicate=addIncome&&ingresos.some(i=>matchesIncome(sale,i));
  if(duplicate&&
    !confirm("Ya hay un ingreso del mismo monto y fecha. ¿Querés registrar otro ingreso por esta venta?")) return;
  const changes={cantidad:lot.cantidad,ventas:[...previous.ventas,sale]};
  const saved=await commit(data=>{
    changeLot(data,previous,changes);
    if(addIncome){
      if(!duplicate&&data.ingresos.some(i=>matchesIncome(sale,i))){
        throw new Error("Se registró un ingreso del mismo monto y fecha en otra pestaña. Revisalo antes de confirmar.");
      }
      const income=GastosFinance.normalizeIncome({
        id:crypto.randomUUID(),loteId:previous.id,ventaId:sale.id,
        date:sale.fechaVenta,amount:sale.precioVenta,currency:sale.precioVentaCurrency,
        frozen:sale.precioVentaFrozen,description:sale.descripcion||"Venta de "+previous.nombre
      });
      changeRecord(data,"ingresos",null,income);
    }
  },"btnConfirmVenta","rentVentaStatus");
  if(saved){
    $("rentVentaPanel").close();
    showToast(addIncome?"Venta e ingreso registrados ✅":"Venta registrada ✅");
  }
}
async function volverInventario(lot,sale){
  const income=linkedIncome(ingresos,lot,sale);
  const message=income
    ?`¿Deshacer la venta, reponer el stock y borrar el ingreso asociado de ${formatAmount(income.currency,income.amount)}?`
    :"¿Deshacer esta venta y reponer el stock?";
  if(!confirm(message)) return;
  if(await commit(data=>{
    changeLot(data,lot,{ventas:lot.ventas.filter(item=>item.id!==sale.id)});
    if(income) changeRecord(data,"ingresos",income,null);
  })) showToast("Venta deshecha");
}
function deleteRent(lot){
  if(!lot.ventas.length&&confirm("¿Borrar este lote del inventario?")){
    commit(data=>changeRecord(data,"rentabilidad",lot,null));
  }
}

function rentConversion(lot,sale=null){
  const ars=sale?sale.precioVentaArs:lot.costoArs, usd=sale?sale.precioVentaUsd:lot.costoUsd;
  const quote=sale?sale.precioVentaFrozen:lot.costoFrozen;
  if(ars===null||usd===null){
    return pendingConversion(lot,sale?"venta":"costo",sale?sale.precioVentaNeedsReview:lot.costoNeedsReview,sale?.id);
  }
  return `<div class="muted">${formatAmount("ARS",ars)} · ${formatAmount("USD",usd)} · ${quoteLabel(quote)}</div>`;
}
function renderStockItem(lot){
  const sold=soldUnits(lot), available=lot.cantidad-sold;
  const li=document.createElement("li");
  li.className="item";
  li.innerHTML=`<div class="productHeader">
      <div><strong>${escapeHtml(lot.nombre)}</strong>
        <div class="rentStock">${available} de ${lot.cantidad} en stock · ${sold} ${sold===1?"vendido":"vendidos"}</div>
      </div>
    </div>
    ${purchaseCosts(lot,sold)}
    <details><summary>Compra del ${rateDateLabel(lot.fechaCompra)}</summary>
      ${rentConversion(lot)}
    </details>
    <div class="actions">
      <button class="rent" data-vender>Vender</button>
      <button class="ghost" data-variants>${lot.variantes?.length?"Colores y talles":"Agregar colores y talles"}</button>
      <button class="ghost" data-edit-photos>${lot.fotos?.length?"Editar fotos":"Agregar fotos"}</button>
      ${lot.ventas.length?"":'<button class="ghost" data-quantity>Ajustar cantidad</button><button class="ghost" data-delrent>Borrar</button>'}
    </div>`;
  li.querySelector(".productHeader").append(GastosPhotos.photoButton(lot.fotos,()=>openProductPhotos(lot)));
  const variants=GastosVariants.stockList(lot,color=>editColorPhoto(lot,color));
  if(variants) li.querySelector(".productHeader").after(variants);
  li.querySelector("[data-variants]").onclick=()=>openVariants(lot);
  li.querySelector("[data-edit-photos]").onclick=()=>openProductPhotos(lot);
  li.querySelector("details").open=lot.costoArs===null||lot.costoUsd===null;
  li.querySelector("[data-vender]").onclick=()=>startVenta(lot);
  if(!lot.ventas.length){
    li.querySelector("[data-quantity]").onclick=()=>adjustQuantity(lot);
    li.querySelector("[data-delrent]").onclick=()=>deleteRent(lot);
  }
  return li;
}
function renderSaleItem({lot,sale}){
  const li=document.createElement("li");
  li.className="item";
  const gain=sale.gananciaNetaArs;
  const income=linkedIncome(ingresos,lot,sale);
  li.innerHTML=`<div class="productHeader">
      <div><strong>${escapeHtml(lot.nombre)} × ${sale.cantidad}</strong>
        ${sale.color||sale.talle?`<div class="saleVariant">
          ${sale.color?`<span>${escapeHtml(sale.color)}</span>`:""}
          ${sale.talle?`<span>Talle ${escapeHtml(sale.talle)}</span>`:""}
        </div>`:""}
        ${sale.descripcion?`<div>${escapeHtml(sale.descripcion)}</div>`:""}
      </div>
    </div>
    <div class="muted">${rateDateLabel(sale.fechaVenta)} · Venta ${formatAmount(sale.precioVentaCurrency,sale.precioVenta)}</div>
    <div class="muted">Costo ${formatAmount(lot.costoCurrency,sale.parte.costo)} + logística ${formatAmount("ARS",sale.parte.gastosLogisticos)}</div>
    ${gain===null?'<div class="muted pendingConversion">Ganancia y margen pendientes</div>'
      :`<div class="rentResult ${financialClass(gain)}">Ganancia ${formatAmount("ARS",gain)} · ${fmtNum(sale.margenPct)}%</div>`}
    ${income?'<div class="muted">Cobro registrado en Ingresos</div>':""}
    <details><summary>Cotizaciones guardadas</summary>
      <div class="muted">Compra del lote · ${rateDateLabel(lot.fechaCompra)}</div>${rentConversion(lot)}
      <div class="muted">Venta · ${rateDateLabel(sale.fechaVenta)}</div>${rentConversion(lot,sale)}
    </details>
    <div class="actions">
      <button class="ghost" data-edit-sale>Editar detalle</button>
      <button class="ghost" data-undo>Deshacer venta</button>
    </div>`;
  if(sale.foto) li.querySelector(".productHeader").append(GastosPhotos.saleThumbnail(sale.foto));
  li.querySelector("[data-edit-sale]").onclick=()=>openSaleDetails(lot,sale);
  li.querySelector("details").open=gain===null;
  li.querySelector("[data-undo]").onclick=()=>volverInventario(lot,sale);
  return li;
}
function renderRentabilidad(){
  const inventario=rentabilidad.filter(lot=>stock(lot)>0);
  const ventas=rentabilidad.flatMap(lot=>lot.ventas.slice().reverse().map(sale=>({lot,sale})))
    .sort((a,b)=>b.sale.fechaVenta.localeCompare(a.sale.fechaVenta));
  const calculated=ventas.filter(({sale})=>Number.isFinite(sale.margenPct));
  const pending=ventas.length-calculated.length;
  $("rentTotalVendidos").textContent=ventas.reduce((sum,{sale})=>sum+sale.cantidad,0);
  $("rentTotalInventario").textContent=inventario.reduce((sum,lot)=>sum+stock(lot),0);
  const average=calculated.length?round2(calculated.reduce((sum,{sale})=>sum+sale.margenPct,0)/calculated.length):null;
  const total=calculated.length?round2(calculated.reduce((sum,{sale})=>sum+sale.gananciaNetaArs,0)):null;
  $("rentMargenProm").textContent=average===null?"—":fmtNum(average)+"%";
  $("rentMargenProm").className=financialClass(average);
  $("rentProfitLabel").textContent=pending?"Ganancia parcial":"Ganancia";
  $("rentProfit").textContent=formatAmount("ARS",total);
  $("rentProfit").className=financialClass(total);
  $("rentPending").hidden=!pending;
  $("rentPending").textContent=`${pending} ${pending===1?"venta pendiente":"ventas pendientes"} de cálculo de margen.`;
  $("rentInventarioEmpty").style.display=inventario.length?"none":"";
  $("rentVendidosEmpty").style.display=ventas.length?"none":"";
  GastosPhotos.releaseImages($("rentInventarioList"));
  GastosPhotos.releaseImages($("rentVendidosList"));
  $("rentInventarioList").replaceChildren(...inventario.map(renderStockItem));
  $("rentVendidosList").replaceChildren(...ventas.map(renderSaleItem));
}

// FECHAS IMPORTANTES
async function onSaveFechaImp(){
  const d=$("fechaImpDate").value,desc=$("fechaImpDesc").value.trim();
  if(!d){showToast("Elegí una fecha","error");return;}
  if(!desc){showToast("Escribí una descripción","error");return;}
  const previous=editingDate;
  const record={...previous,id:previous?.id??crypto.randomUUID(),date:d,description:desc};
  if(await commit(data=>{
    changeRecord(data,"fechasImp",previous,record);
    data.fechasImp.sort((a,b)=>a.date.localeCompare(b.date));
  },"btnSaveFechaImp")){
    resetImportantDate();
    showToast("Fecha guardada ✅");
  }
}
function renderFechasImpList(){
  const ul=$("fechasImpList");if(!ul)return;ul.innerHTML="";
  $("fechasImpEmpty").style.display=fechasImp.length?"none":"";
  fechasImp.forEach(f=>{
    const li=document.createElement("li");li.className="item";
    li.innerHTML=`<div class="itemTop"><div><strong>${escapeHtml(f.description)}</strong><div class="muted">${escapeHtml(dayLabel(f.date))}</div></div><div class="actions"><button class="ghost" data-editfimp="${escapeHtml(f.id)}">Editar</button><button class="ghost" data-delfimp="${escapeHtml(f.id)}">Borrar</button></div></div>`;
    ul.appendChild(li);
  });
  ul.querySelectorAll("button[data-editfimp]").forEach(b=>b.onclick=()=>editFechaImp(b.getAttribute("data-editfimp")));
  ul.querySelectorAll("button[data-delfimp]").forEach(b=>b.onclick=()=>deleteFechaImp(b.getAttribute("data-delfimp")));
}
function editFechaImp(id){
  const f=fechasImp.find(x=>x.id===id);if(!f)return;
  editingDate=f;
  setChoiceValue("fechaImpDate",f.date);$("fechaImpDesc").value=f.description;
  $("btnSaveFechaImp").textContent="Actualizar fecha";
  $("btnCancelFechaImp").hidden=false;
  $("fechaImpDesc").focus();
}
function resetImportantDate(cancelled=false){
  editingDate=null;
  if(cancelled) setChoiceValue("fechaImpDate",todayISO());
  $("fechaImpDesc").value="";
  $("btnSaveFechaImp").textContent="Guardar";
  $("btnCancelFechaImp").hidden=true;
}
function deleteFechaImp(id){
  const record=fechasImp.find(f=>f.id===id);
  if(record&&confirm("¿Borrar esta fecha importante?")) commit(data=>changeRecord(data,"fechasImp",record,null));
}
function getProximasFechas(){
  const hoy=new Date(todayISO()+"T00:00:00");
  const limite=new Date(hoy); limite.setDate(limite.getDate()+7);
  return fechasImp.filter(f=>{
    const fd=new Date(f.date+"T00:00:00");
    return fd>=hoy && fd<=limite;
  }).sort((a,b)=>a.date.localeCompare(b.date));
}
function checkFechasProximas(){
  const proximas=getProximasFechas();
  if(!proximas.length) return;
  const hoy=new Date(todayISO()+"T00:00:00");
  const lines=proximas.map(f=>{
    const fd=new Date(f.date+"T00:00:00");
    const dias=Math.round((fd-hoy)/86400000);
    const cuando=dias===0?"hoy":dias===1?"mañana":`en ${dias} días`;
    return `• ${f.description} — ${cuando} (${f.date})`;
  });
  alert(`⭐ Fechas importantes próximas:\n\n${lines.join("\n")}`);
}
function renderBellDropdown(){
  const proximas=getProximasFechas();
  const cont=$("bellDropdown");
  if(!proximas.length){
    cont.innerHTML=`<div class="muted" style="font-size:13px;">No hay fechas importantes próximas.</div>`;
    return;
  }
  const hoy=new Date(todayISO()+"T00:00:00");
  cont.innerHTML=`<div style="font-weight:800;margin-bottom:10px;">Próximas fechas</div>`+proximas.map(f=>{
    const fd=new Date(f.date+"T00:00:00");
    const dias=Math.round((fd-hoy)/86400000);
    const cuando=dias===0?"hoy":dias===1?"mañana":`en ${dias} días`;
    return `<div style="padding:8px 0;border-top:1px solid var(--stroke);"><strong>${escapeHtml(f.description)}</strong><div class="muted" style="font-size:12px;">${cuando} • ${escapeHtml(f.date)}</div></div>`;
  }).join("");
}
function updateBellDot(){
  const dot=$("bellDot"); if(!dot) return;
  dot.style.display=getProximasFechas().length?"block":"none";
}

// COPIA DE SEGURIDAD (BACKUP)
function backupDocument(state,exportDate=new Date().toISOString()){
  return {version:2,exportDate,...state.data};
}

function downloadBackup(data,label){
  const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");
  a.href=url;
  a.download=`gastos-backup-${label}${todayISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function exportBackup(){
  try{ downloadBackup(await GastosStorage.exportPhotos(backupDocument(await GastosStorage.read())),""); }
  catch(error){ showToast(error.message,"error"); }
}

function exportLegacyBackup(){
  try{ downloadBackup(GastosStorage.legacyBackup(),"anterior-"); }
  catch(error){
    try{
      downloadBackup({exportDate:new Date().toISOString(),datosAnteriores:GastosStorage.legacyRaw()},"recuperacion-");
      showToast("Exportamos los datos anteriores sin procesar para poder revisarlos.");
    }catch{ showToast(error.message,"error"); }
  }
}

async function importBackup(event){
  const input=event.target, file=input.files?.[0];
  input.value="";
  if(!file) return;
  try{
    const backup=GastosStorage.parseBackup(await file.text());
    const current=await GastosStorage.read();
    showBackupPreview(backup,current,"import");
  }catch(error){ showToast(error.message,"error"); }
}

async function previewPreviousBackup(){
  try{
    const base=await GastosStorage.read();
    const previous=await GastosStorage.previous();
    const current=await GastosStorage.read();
    if(base.revision!==current.revision) throw new Error("Los datos cambiaron. Volvé a abrir la copia previa.");
    if(!previous) throw new Error("No hay una copia previa.");
    const backup=await GastosStorage.exportPhotos(backupDocument(previous,previous.capturedAt));
    showBackupPreview(backup,current,current.canUndo?"undo":"previous");
  }catch(error){ showToast(error.message,"error"); }
}

function showBackupPreview(backup,current,mode){
  backupDraft={backup,revision:current.revision,mode};
  $("backupTitle").textContent=mode==="import"?"Revisar copia de seguridad":"Copia anterior a la restauración";
  $("backupSummary").textContent=`Copia del ${rateDateLabel(backup.exportDate)}. Al confirmar, se reemplazarán las secciones indicadas.`;
  const sections={gastos:"Gastos",ingresos:"Ingresos",eventos:"Eventos",fechasImp:"Fechas importantes",rentabilidad:"Rentabilidad",methods:"Métodos de pago"};
  const lines=Object.entries(sections).map(([section,label])=>{
    const li=document.createElement("li");
    li.textContent=section in backup?`${label}: ${backup[section].length}`:`${label}: se conservan los registros actuales`;
    return li;
  });
  const other=document.createElement("li");
  const photos=backup.rentabilidad?.reduce((sum,lot)=>
    sum+(lot.fotos?.length||0)+(lot.fotosColor?.length||0)+(lot.ventas?.filter(sale=>sale.foto).length||0),0);
  if(photos){
    const line=document.createElement("li");
    line.textContent="Fotos de productos y ventas: "+photos;
    lines.push(line);
  }
  other.textContent="También se reemplazarán las preferencias y la cotización guardada.";
  const money=document.createElement("li");
  money.textContent=backup.availableMoney?.ARS||backup.availableMoney?.USD
    ?"Dinero disponible: se cargarán los saldos de la copia."
    :"Dinero disponible: quedará por configurar.";
  $("backupCounts").replaceChildren(...lines,money,other);
  $("backupStatus").textContent=mode==="previous"?"Esta restauración también reemplazará los cambios guardados después de la anterior.":"";
  $("btnConfirmBackup").textContent=mode==="undo"?"Deshacer restauración":"Restaurar copia";
  $("btnDownloadPrevious").hidden=mode==="import";
  if(!$("backupDialog").open) $("backupDialog").showModal();
}

async function confirmBackup(){
  const draft=backupDraft, button=$("btnConfirmBackup");
  if(!draft||button.disabled) return;
  button.disabled=true;
  $("btnCancelBackup").disabled=true;
  try{
    const next=draft.mode==="undo"
      ?await GastosStorage.undo(draft.revision)
      :await GastosStorage.restore(draft.backup,draft.revision);
    acceptSnapshot(next);
    $("backupDialog").close();
    showToast(draft.mode==="undo"?"Restauración deshecha.":"Copia restaurada.");
  }catch(error){
    if(!$("backupDialog").open) return;
    const current=await GastosStorage.read().catch(()=>null);
    if(current && current.revision!==draft.revision){
      if(draft.mode==="import") showBackupPreview(draft.backup,current,"import");
      else await previewPreviousBackup();
    }
    $("backupStatus").textContent=error.message;
  }finally{
    button.disabled=false;
    $("btnCancelBackup").disabled=false;
  }
}

// Toasts
function showToast(msg,type="success"){
  const cont=$("toastContainer");if(!cont)return;
  const t=document.createElement("div");
  t.className=`toast ${type}`;
  t.textContent=msg;
  cont.appendChild(t);
  void t.offsetWidth; // fija el estado inicial para que la transición realmente corra
  t.classList.add("show");
  setTimeout(()=>{
    t.classList.remove("show");
    setTimeout(()=>t.remove(),300);
  },2600);
}

// Helpers
function todayISO(){const d=new Date(),off=d.getTimezoneOffset(); return new Date(d.getTime()-off*60000).toISOString().slice(0,10);}
function monthISO(d){const off=d.getTimezoneOffset(); return new Date(d.getTime()-off*60000).toISOString().slice(0,7);}
function round2(n){return Math.round((Number(n)+Number.EPSILON)*100)/100;}
function fmtNum(n){return Number(n).toLocaleString("es-AR",{maximumFractionDigits:2,minimumFractionDigits:0});}
function fmtARS(n){return Number(n).toLocaleString("es-AR",{style:"currency",currency:"ARS",maximumFractionDigits:2});}
function formatAmount(currency,amount){return Number.isFinite(amount)?`${currency} ${fmtNum(amount)}`:"—";}
function fmtUSD(n){return Number(n).toLocaleString("es-AR",{style:"currency",currency:"USD",maximumFractionDigits:2});}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

// SW (PWA)
if("serviceWorker" in navigator){
  const previousController=navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange",()=>{
    if(previousController&&$("btnLegacyBackup").hidden) showStorageNotice("Gastos2 se actualizó. Recargá las pestañas que tuvieras abiertas para usar la nueva versión.");
  });
  window.addEventListener("load",async()=>{
    try{
      const registration=await navigator.serviceWorker.register("sw.js");
      const showPendingUpdate=()=>{
        if($("btnLegacyBackup").hidden){
          showStorageNotice("Hay una actualización de Gastos2 lista. Cerrá las pestañas de la app y volvé a abrirla para aplicarla.");
        }
      };
      if(registration.waiting) showPendingUpdate();
      registration.addEventListener("updatefound",()=>{
        const worker=registration.installing;
        worker?.addEventListener("statechange",()=>{
          if(worker.state==="installed"&&navigator.serviceWorker.controller) showPendingUpdate();
        });
      });
    }catch(error){ console.warn(error); }
  });
}

function addSwipeNavigation(){
  // El orden coincide con la barra inferior y las dos secciones de Más.
  // Evita dispararse cuando estás escribiendo en inputs o haciendo scroll vertical.
  let startX=0, startY=0, startT=0, moved=false;
  const THRESH_X = 60;     // px mínimos horizontal
  const THRESH_RATIO = 1.2; // debe ser más horizontal que vertical
  const MAX_TIME = 800;    // ms

  function isFormEl(el){
    if(!el) return false;
    const tag = (el.tagName||"").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  document.addEventListener("touchstart", (e)=>{
    if(!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    startT = Date.now();
    moved = false;
  }, {passive:true});

  document.addEventListener("touchmove", (e)=>{
    moved = true;
  }, {passive:true});

  document.addEventListener("touchend", (e)=>{
    // Los diálogos y los selectores manejan sus propios gestos.
    const target = e.target;
    if(document.querySelector("dialog[open]")||isFormEl(target)||
      target?.closest?.("input, textarea, select, button, header, .dock, .actions, .datePickerTrigger, .timePickerTrigger, .segmentedChoice, .methodPickerTrigger")) return;

    const dt = Date.now() - startT;
    if(dt > MAX_TIME) return;

    // touchend no siempre trae changedTouches, fallback
    const t = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
    if(!t) return;

    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if(Math.abs(dx) < THRESH_X) return;
    if(Math.abs(dx) < Math.abs(dy) * THRESH_RATIO) return; // era más vertical

    // mapping
    const order = ["add","list","ingresos","rentabilidad","month","events"];
    let idx = order.indexOf(currentView);
    if(idx === -1) idx = 0;

    if(dx < 0 && idx < order.length - 1){
      showView(order[idx+1]);
    } else if(dx > 0 && idx > 0){
      showView(order[idx-1]);
    }
  }, {passive:true});
}

init();
