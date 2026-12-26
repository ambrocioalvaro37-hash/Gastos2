(() => {
  "use strict";

  const {variantKey,variantStock}=GastosFinance;
  const defaultSizes=["S","M","L","XL"];
  const colorLimit=60, sizeLimit=30;

  function element(tag,className,text){
    const node=document.createElement(tag);
    if(className) node.className=className;
    if(text!==undefined) node.textContent=text;
    return node;
  }
  function describe({color,talle}){
    return [color,talle&&`talle ${talle}`].filter(Boolean).join(", ");
  }
  function sameText(a,b){
    return variantKey({color:a})===variantKey({color:b});
  }

  // De menor a mayor: letras, números y al final el resto en su orden original.
  const letterSizes=["xxs","xs","s","m","l","xl","xxl","2xl","xxxl","3xl","4xl","5xl"];
  function sizeRank(size){
    const letter=letterSizes.indexOf(size.trim().toLowerCase());
    const number=parseFloat(size);
    return letter>=0 ? letter : Number.isFinite(number) ? 100+number : Infinity;
  }
  function bySize(a,b){
    const first=sizeRank(a), second=sizeRank(b);
    return first===second ? 0 : first-second;
  }

  function colorPhoto(lot,color){
    return (color&&lot.fotosColor?.find(entry=>sameText(entry.color,color))?.foto)||null;
  }
  function fillPhoto(slot,photo){
    GastosPhotos.releaseImages(slot);
    if(photo) slot.replaceChildren(GastosPhotos.thumbnail(photo,""));
    else slot.innerHTML='<svg class="icon" aria-hidden="true"><use href="#i-camera"/></svg>';
  }
  function photoSlot(tag,photo){
    const slot=element(tag,"colorPhoto");
    if(tag==="button") slot.type="button";
    fillPhoto(slot,photo);
    return slot;
  }

  // Una fila por color, en el orden en que se cargaron.
  function rowsByColor(items,cell,slotFor=null){
    const colors=new Map();
    for(const item of items){
      const key=variantKey({color:item.color});
      if(!colors.has(key)) colors.set(key,[]);
      colors.get(key).push(item);
    }
    return [...colors.values()].map(group=>{
      const row=element("li","variantRow"), sizes=element("div","variantSizes");
      sizes.append(...group.sort((a,b)=>bySize(a.talle,b.talle)).map(cell));
      const {color}=group[0];
      if(slotFor&&color){
        row.classList.add("has-photo");
        row.append(slotFor(color));
      }
      row.append(element("span","variantColor",color||(colors.size===1?"Por talle":"Sin color")),sizes);
      return row;
    });
  }

  // Lo que queda de cada color y talle, para la lista del inventario.
  function stockList(lot,editPhoto){
    const {items,sinDetallar}=variantStock(lot);
    if(!items.length) return null;
    const box=element("div","variantStock");
    const list=element("ul");
    list.setAttribute("aria-label","Quedan por color y talle");
    list.append(...rowsByColor(items,item=>{
      const tag=element("span",item.quedan?"variantTag":"variantTag is-out");
      if(item.talle) tag.append(element("span","",item.talle)," ");
      const left=element("strong","",item.quedan?"×":"agotado");
      if(item.quedan) left.append(element("span","",item.quedan));
      tag.append(left);
      return tag;
    },color=>{
      const photo=colorPhoto(lot,color), slot=photoSlot("button",photo);
      slot.setAttribute("aria-label",photo?`Ampliar foto de ${color}`:`Agregar foto de ${color}`);
      slot.onclick=()=>photo
        ?GastosPhotos.viewPhoto([photo],0,null,{title:color,onEdit:()=>editPhoto(color)})
        :editPhoto(color);
      return slot;
    }));
    // Primero los colores que todavía se pueden vender.
    const soldOut=[...list.children].filter(row=>!row.querySelector(".variantTag:not(.is-out)"));
    for(const row of soldOut) row.classList.add("is-out");
    list.append(...soldOut);
    box.append(list);
    if(sinDetallar>0){
      box.append(element("p","variantNote",
        sinDetallar===1?"Falta detallar 1 unidad.":`Faltan detallar ${sinDetallar} unidades.`));
    }
    return box;
  }

  function parseSizes(text){
    const parts=text.split(/[,;]/);
    // «S M L» también se entiende, pero «Talle único» queda como un solo talle.
    const words=text.trim().split(/\s+/);
    const sizes=parts.length===1&&words.every(word=>word.length<=4) ? words : parts;
    return sizes.map(size=>size.trim().replace(/\s+/g," ").slice(0,sizeLimit))
      .filter((size,index,all)=>size&&all.findIndex(other=>sameText(other,size))===index);
  }

  let editors=0;
  // Se cargan las unidades que quedan. Las ya vendidas se suman al guardar.
  function createEditor(container,lotPhotos){
    const prefix=`variants${++editors}`;
    const sizesLabel=element("label","","Talles, separados por comas");
    const sizesInput=element("input");
    sizesInput.id=`${prefix}Sizes`;
    sizesLabel.htmlFor=sizesInput.id;
    sizesInput.placeholder="Ej. S, M, L, XL";
    sizesInput.autocomplete="off";
    const blocks=element("div","variantBlocks");
    const add=element("button","ghost variantAdd","Agregar color");
    add.type="button";
    const status=element("p","variantStatus");
    status.setAttribute("role","status");
    container.append(sizesLabel,sizesInput,blocks,add,status);
    let colors=[], limit=0, soldKeys=new Set();

    const quantityOf=value=>value===""||value===undefined ? 0 : Number(value);
    const valid=value=>Number.isSafeInteger(value)&&value>=0;

    function columns(){
      const sizes=parseSizes(sizesInput.value);
      // Un talle con unidades cargadas no desaparece mientras se cambia la lista.
      for(const {values} of colors){
        for(const {size,value} of values.values()){
          if(quantityOf(value)!==0&&!sizes.some(other=>sameText(other,size))) sizes.push(size);
        }
      }
      return sizes.length?sizes:[""];
    }
    function sum(){
      let total=0;
      for(const {values} of colors) for(const {value} of values.values()){
        const quantity=quantityOf(value);
        if(valid(quantity)) total+=quantity;
      }
      return total;
    }
    function updateStatus(){
      const total=sum(), over=total>limit;
      status.classList.toggle("is-over",over);
      status.classList.toggle("is-complete",total>0&&total===limit);
      const noun=limit===1?"unidad":"unidades";
      status.textContent=over ? `Cargaste ${total} y son ${limit} ${noun}. ${total-limit===1?"Sobra 1":`Sobran ${total-limit}`}.`
        : total===limit&&total>0 ? `Cargaste las ${limit} ${noun}.`.replace("las 1 ","la única ")
        : `Cargaste ${total} de ${limit} ${noun}.`;
    }
    function renderSizes(block,entry){
      const sizes=columns();
      const old=new Map([...block.children].map(label=>[label.dataset.size,label]));
      block.replaceChildren(...sizes.map(size=>{
        const key=variantKey({talle:size});
        const label=old.get(key)??element("label");
        if(!old.has(key)){
          const input=element("input");
          input.type="number";
          input.min="0";
          input.step="1";
          input.inputMode="numeric";
          input.placeholder="0";
          input.value=entry.values.get(key)?.value??"";
          input.oninput=()=>{
            // Un número a medio escribir no cuenta como cero.
            entry.values.set(key,{size,value:input.validity.badInput?"NaN":input.value});
            updateStatus();
          };
          label.dataset.size=key;
          label.append(element("span"),input);
        }
        label.firstChild.textContent=size||(sizes.length>1?"Sin talle":"Cantidad");
        return label;
      }));
    }
    function renderAllSizes(){
      [...blocks.children].forEach((block,index)=>renderSizes(block.querySelector(".variantInputs"),colors[index]));
    }
    function addBlock(entry){
      colors.push(entry);
      const block=element("div","variantBlock");
      const head=element("div","variantHead");
      const input=element("input");
      input.placeholder="Color, ej. Negro";
      input.setAttribute("aria-label","Color");
      input.maxLength=colorLimit;
      input.autocomplete="off";
      input.value=entry.color;
      const sizes=element("div","variantInputs");
      sizes.setAttribute("role","group");
      const slot=photoSlot("button",entry.foto);
      const name=()=>{
        const label=entry.color.trim()||"este color";
        sizes.setAttribute("aria-label",`Unidades de ${label}`);
        slot.setAttribute("aria-label",`${entry.foto?"Cambiar":"Agregar"} foto de ${label}`);
      };
      slot.onclick=()=>GastosPhotos.chooseColorPhoto({
        color:entry.color.trim(),photos:lotPhotos(),original:entry.foto??null,
        onSelect(photo){entry.foto=photo;fillPhoto(slot,photo);name();}
      });
      input.oninput=()=>{entry.color=input.value;name();};
      name();
      const remove=element("button","ghost variantRemove");
      remove.type="button";
      remove.setAttribute("aria-label","Quitar este color");
      remove.innerHTML='<svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>';
      remove.onclick=()=>{
        colors.splice(colors.indexOf(entry),1);
        GastosPhotos.releaseImages(block);
        block.remove();
        if(!colors.length) addBlock({color:"",values:new Map()});
        renderAllSizes();
        updateStatus();
        add.focus();
      };
      head.append(slot,input,remove);
      renderSizes(sizes,entry);
      block.append(head,sizes);
      blocks.append(block);
      return input;
    }
    sizesInput.oninput=()=>{renderAllSizes();updateStatus();};
    add.onclick=()=>addBlock({color:"",values:new Map()}).focus();

    function reset(lot=null){
      colors=[];
      GastosPhotos.releaseImages(blocks);
      blocks.replaceChildren();
      const items=lot ? variantStock(lot).items : [];
      soldKeys=new Set((lot?.ventas??[]).map(variantKey));
      const known=[...items,...(lot?.ventas??[]).filter(sale=>sale.color||sale.talle)
        .map(sale=>({color:sale.color??"",talle:sale.talle??"",quedan:0}))];
      const sizes=[];
      for(const {talle} of known) if(talle&&!sizes.some(size=>sameText(size,talle))) sizes.push(talle);
      // La primera vez se ofrecen S, M, L y XL, salvo que ya se hayan vendido talles de otro tipo.
      if(!items.length&&sizes.every(size=>letterSizes.includes(size.toLowerCase()))){
        for(const size of defaultSizes) if(!sizes.some(other=>sameText(other,size))) sizes.push(size);
      }
      sizesInput.value=sizes.sort(bySize).join(", ");
      const entries=new Map();
      for(const {color,talle,quedan} of known){
        const colorKey=variantKey({color}), sizeKey=variantKey({talle});
        if(!entries.has(colorKey)) entries.set(colorKey,{color,foto:lot&&colorPhoto(lot,color),values:new Map()});
        const {values}=entries.get(colorKey);
        if(!values.has(sizeKey)) values.set(sizeKey,{size:talle,value:quedan?String(quedan):""});
      }
      if(!entries.size) entries.set("",{color:"",values:new Map()});
      for(const entry of entries.values()) addBlock(entry);
      renderAllSizes();
      updateStatus();
    }

    // Devuelve las unidades que quedan o explica qué falta corregir.
    function read(){
      const items=[], photos=[], names=new Set();
      for(const entry of colors){
        const color=entry.color.trim().replace(/\s+/g," ");
        const cells=columns().map(size=>({
          color,talle:size,quedan:quantityOf(entry.values.get(variantKey({talle:size}))?.value)
        }));
        if(cells.some(cell=>!valid(cell.quedan))) return {error:`Revisá las cantidades${color?` de ${color}`:""}. Tienen que ser números enteros.`};
        const filled=cells.filter(cell=>cell.quedan>0);
        if(!color&&!filled.length&&!entry.foto) continue;
        if(!color&&entry.foto||filled.some(cell=>!cell.color&&!cell.talle)) return {error:"Poné el nombre del color."};
        if(!color&&colors.length>1) return {error:"Falta el nombre de un color."};
        const key=variantKey({color});
        if(names.has(key)) return {error:`${color} está cargado dos veces. Juntá sus cantidades.`};
        names.add(key);
        if(!filled.length&&!cells.some(cell=>soldKeys.has(variantKey(cell)))) return {error:`Poné cuántas unidades hay de ${color}, o quitá ese color.`};
        items.push(...filled);
        if(entry.foto) photos.push({color,foto:entry.foto});
      }
      const total=items.reduce((acc,item)=>acc+item.quedan,0);
      if(total>limit) return {error:`Cargaste ${total} unidades y son ${limit}. Revisá las cantidades.`};
      return {items,total,photos};
    }
    reset();
    return {
      reset,read,
      set limit(value){
        limit=Number.isSafeInteger(value)&&value>0?value:0;
        updateStatus();
      }
    };
  }

  // Elige qué unidad se vende. Las que no se detallaron usan los campos escritos a mano.
  function createPicker(container,onChange){
    const list=container.querySelector("ul");
    let items=[], picked=null, manual=true, loose=0;

    function select(item){
      picked=item;
      manual=item===null;
      for(const button of list.querySelectorAll("button")){
        button.setAttribute("aria-pressed",manual?button.dataset.variant==="manual":button.dataset.variant===item.key);
      }
      onChange();
    }
    function button(text,label,key,action){
      const node=element("button","variantTag",text);
      node.type="button";
      node.dataset.variant=key;
      node.setAttribute("aria-label",label);
      node.setAttribute("aria-pressed","false");
      node.onclick=()=>{
        action();
        node.dispatchEvent(new Event("input",{bubbles:true}));
      };
      return node;
    }
    function reset(lot={},sale={}){
      const active=!!lot.variantes?.length;
      container.hidden=!active;
      items=[];
      loose=0;
      picked=null;
      manual=!active;
      GastosPhotos.releaseImages(list);
      list.replaceChildren();
      if(active){
        // Al editar una venta, sus unidades vuelven a estar disponibles.
        const current=variantStock({...lot,ventas:lot.ventas.filter(entry=>entry!==sale)});
        const wanted=sale.color||sale.talle ? variantKey(sale) : null;
        items=current.items.filter(item=>item.quedan>0||item.key===wanted);
        loose=Math.max(0,current.sinDetallar);
        list.append(...rowsByColor(items,item=>button(
          [item.talle,`×${item.quedan}`].filter(Boolean).join(" "),
          `${describe(item)}, ${item.quedan===1?"queda 1":`quedan ${item.quedan}`}`,item.key,()=>select(item)
        ),lot.fotosColor?.length?color=>photoSlot("span",colorPhoto(lot,color)):null));
        const match=items.find(item=>item.key===wanted);
        const other=!match&&(wanted!==null||!!sale.id);
        if(loose||other){
          const row=element("li","variantRow");
          const cell=element("div","variantSizes");
          cell.append(button(loose?`×${loose}`:"Otro","Otra unidad sin detallar","manual",()=>select(null)));
          row.append(element("span","variantColor","Sin detallar"),cell);
          list.append(row);
        }
        if(match) select(match);
        else if(other) select(null);
        else if(items.length===1&&!loose) select(items[0]);
      }
      onChange();
    }
    return {
      reset,
      get picked(){return picked;},
      get manual(){return manual;},
      get missing(){return !manual&&!picked;},
      // null significa que solo limita el stock total del lote.
      get available(){return container.hidden ? null : picked ? picked.quedan : manual ? loose : null;}
    };
  }

  globalThis.GastosVariants={createEditor,createPicker,stockList,describe,colorPhoto};
})();
