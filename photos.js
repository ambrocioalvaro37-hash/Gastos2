(() => {
  "use strict";

  const {photoLimit,photoMaxSide,photoMaxBytes,photoMaxZoom}=GastosStorage;
  const viewer=document.getElementById("photoViewer");
  const viewerImage=document.getElementById("viewerImage");

  // Se guardan solo los píxeles redimensionados, sin el original ni sus metadatos.
  async function preparePhoto(file){
    if(!/^image\/(jpeg|png|webp|gif|avif|hei[cf])$/i.test(file.type)){
      throw new Error("Elegí una foto compatible, por ejemplo JPG, PNG o WebP.");
    }
    if(file.size>32*1024*1024) throw new Error("Elegí una foto de hasta 32 MB.");
    const image=new Image();
    const source=URL.createObjectURL(file);
    try{
      image.src=source;
      await image.decode();
      const canvas=document.createElement("canvas");
      const ctx=canvas.getContext("2d",{alpha:false});
      const side=Math.max(image.naturalWidth,image.naturalHeight);
      for(const [limit,quality] of [[photoMaxSide,.83],[photoMaxSide,.66],[960,.62],[640,.6]]){
        const scale=Math.min(1,limit/side);
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        ctx.fillStyle="white";
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
        if(blob?.size && blob.size<=photoMaxBytes) return {id:crypto.randomUUID(),blob};
      }
    }catch{
      throw new Error("No se pudo abrir la foto. Probá con otro archivo JPG, PNG o WebP.");
    }finally{
      URL.revokeObjectURL(source);
      image.removeAttribute("src");
    }
    throw new Error("No se pudo comprimir la foto. Probá con una más chica.");
  }

  function photoImage(photo,alt){
    const img=document.createElement("img");
    img.alt=alt;
    img.decoding="async";
    img.loading="lazy";
    img.src=URL.createObjectURL(photo.blob);
    return img;
  }

  // El encuadre solo cambia la miniatura. La foto se guarda completa.
  const centered={x:.5,y:.5,zoom:1};
  function applyFraming(img,{x,y,zoom}){
    const point=`${x*100}% ${y*100}%`;
    img.style.objectPosition=img.style.transformOrigin=point;
    img.style.transform=zoom>1?`scale(${zoom})`:"";
  }
  function thumbnail(photo,alt){
    const img=photoImage(photo,alt);
    if(photo.encuadre) applyFraming(img,photo.encuadre);
    return img;
  }

  // Los selectores y las listas se vuelven a dibujar al cambiar de producto.
  function releaseImages(root){
    for(const img of root.querySelectorAll('img[src^="blob:"]')) URL.revokeObjectURL(img.src);
  }

  function photoButton(photos,onEdit){
    const button=document.createElement("button");
    button.type="button";
    button.dataset.photos="";
    button.className="productPhotos";
    if(photos?.length){
      button.append(thumbnail(photos[0],""));
      button.setAttribute("aria-label","Ver o editar fotos del producto");
      const count=document.createElement("span");
      count.textContent=photos.length===1?"1 foto":photos.length+" fotos";
      button.append(count);
    }else{
      button.innerHTML='<svg class="icon" aria-hidden="true"><use href="#i-camera"/></svg> Fotos';
      button.setAttribute("aria-label","Agregar fotos del producto");
    }
    button.onclick=onEdit;
    return button;
  }

  function viewPhoto(photos,index,setCover,{title="",onEdit=null}={}){
    const prev=document.getElementById("prevPhoto"), next=document.getElementById("nextPhoto");
    const cover=document.getElementById("makeCover"), edit=document.getElementById("editViewed");
    edit.hidden=!onEdit;
    edit.onclick=()=>{
      viewer.close();
      onEdit();
    };
    function show(step){
      index=(index+step+photos.length)%photos.length;
      const label=title||"Foto "+(index+1)+" de "+photos.length;
      document.getElementById("viewerTitle").textContent=label;
      releaseImages(viewerImage);
      viewerImage.replaceChildren(photoImage(photos[index],label));
      cover.textContent=index===0?"Portada actual":"Usar de portada";
      cover.disabled=index===0;
    }
    prev.onclick=()=>show(-1);
    next.onclick=()=>show(1);
    viewer.onkeydown=event=>{
      if(event.key==="ArrowLeft") show(-1);
      if(event.key==="ArrowRight") show(1);
    };
    cover.onclick=()=>{
      viewer.close();
      setCover(index);
    };
    viewer.onclose=()=>{
      if(viewer.open) return;
      releaseImages(viewerImage);
      viewerImage.replaceChildren();
      viewer.onkeydown=prev.onclick=next.onclick=cover.onclick=null;
    };
    viewer.querySelector(".photoNav").hidden=photos.length<2;
    document.getElementById("closeViewer").onclick=()=>viewer.close();
    show(0);
    viewer.showModal();
  }

  function bindSources(container,onChange,multiple){
    const sources=container.querySelector(".photoSources");
    sources.append(document.getElementById("photoSourceButtons").content.cloneNode(true));
    if(multiple){
      const gallery=sources.querySelector("input:not([capture])");
      gallery.multiple=true;
      gallery.setAttribute("aria-label","Elegir fotos");
    }
    for(const input of sources.querySelectorAll("input")){
      input.previousElementSibling.onclick=()=>input.click();
      input.onchange=()=>onChange(input);
    }
  }

  function saleThumbnail(photo){
    const button=document.createElement("button");
    button.type="button";
    button.className="productPhotos";
    button.setAttribute("aria-label","Ampliar foto de la venta");
    button.append(thumbnail(photo,""));
    button.onclick=()=>viewPhoto([photo],0);
    return button;
  }

  // Una venta o un color guardan la imagen elegida, no la posición que ocupa en el lote.
  function createPhotoPicker(){
    const dialog=document.getElementById("salePhotoDialog");
    const fields=dialog.querySelector("fieldset");
    const message=fields.querySelector(".photoMessage");
    const options=document.getElementById("saleLotOptions");
    const selection=document.getElementById("salePhotoSelection");
    const frame=document.getElementById("photoFrame");
    const zoomInput=document.getElementById("photoZoom");
    const pointers=new Map();
    const apply=document.getElementById("btnApplySalePhoto");
    let draft=null;

    const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
    // Tamaño de la foto cuando cubre justo el cuadro, sin acercar.
    function covered(){
      const img=frame.firstChild, side=frame.clientWidth;
      const ratio=img?.naturalWidth/img?.naturalHeight||1;
      return {side,x:side*Math.max(1,ratio),y:side*Math.max(1,1/ratio)};
    }
    function showFraming(){
      if(frame.firstChild) applyFraming(frame.firstChild,draft.view);
      zoomInput.value=draft.view.zoom;
    }
    function move(dx,dy){
      const size=covered(), view=draft.view;
      for(const [axis,delta] of [["x",dx],["y",dy]]){
        const spare=size[axis]*view.zoom-size.side;
        if(spare>1) view[axis]=clamp(view[axis]-delta/spare,0,1);
      }
      showFraming();
    }
    // Al acercar se mantiene lo que está en el medio del cuadro.
    function setZoom(value){
      const size=covered(), view=draft.view, next=clamp(value,1,photoMaxZoom);
      for(const axis of ["x","y"]){
        const before=size[axis]*view.zoom, after=size[axis]*next;
        const middle=(size.side/2+view[axis]*(before-size.side))/before;
        view[axis]=after-size.side>1?clamp((middle*after-size.side/2)/(after-size.side),0,1):.5;
      }
      view.zoom=next;
      showFraming();
    }
    zoomInput.max=photoMaxZoom;
    zoomInput.oninput=()=>setZoom(zoomInput.valueAsNumber);
    frame.onpointerdown=event=>{
      if(event.button||fields.disabled||pointers.size>1) return;
      frame.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    };
    frame.onpointermove=event=>{
      const last=pointers.get(event.pointerId);
      if(!last||!draft?.photo) return;
      const now={x:event.clientX,y:event.clientY};
      const other=[...pointers].find(([id])=>id!==event.pointerId)?.[1];
      pointers.set(event.pointerId,now);
      if(other){
        const before=Math.hypot(last.x-other.x,last.y-other.y), after=Math.hypot(now.x-other.x,now.y-other.y);
        if(before>10&&after>10) setZoom(draft.view.zoom*after/before);
      }
      const share=other?.5:1;
      move((now.x-last.x)*share,(now.y-last.y)*share);
    };
    frame.onpointerup=frame.onpointercancel=event=>pointers.delete(event.pointerId);
    frame.onkeydown=event=>{
      const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if(!step) return;
      event.preventDefault();
      move(...step.map(value=>value*frame.clientWidth*.04));
    };
    function framedPhoto(){
      const {photo,view}=draft, saved=photo?.encuadre??centered;
      const encuadre=Object.fromEntries(Object.entries(view).map(([key,value])=>[key,Math.round(value*1000)/1000]));
      const same=other=>Object.keys(centered).every(key=>encuadre[key]===other[key]);
      if(!photo||same(saved)) return photo;
      return {id:crypto.randomUUID(),blob:photo.blob,...(same(centered)?{}:{encuadre})};
    }

    function select(photo){
      draft.photo=photo;
      draft.view={...(photo?.encuadre??centered)};
      pointers.clear();
      message.textContent="";
      releaseImages(frame);
      frame.replaceChildren();
      if(photo){
        const img=photoImage(photo,"");
        img.loading="eager";
        img.draggable=false;
        frame.append(img);
      }
      showFraming();
      selection.hidden=!photo;
      dialog.scrollTop=0;
      for(const button of options.children){
        button.setAttribute("aria-pressed",button.dataset.lotPhoto===photo?.id);
      }
      apply.disabled=!photo&&!draft.original;
      apply.textContent=!draft.original?"Usar foto":!photo?"Sin foto":photo===draft.original?"Guardar":"Usar foto";
    }
    bindSources(dialog,async input=>{
      const file=input.files[0], current=draft;
      input.value="";
      if(!file||!current||fields.disabled) return;
      fields.disabled=apply.disabled=true;
      message.textContent="Preparando foto…";
      try{
        const photo=await preparePhoto(file);
        if(current===draft) select(photo);
      }catch(error){
        if(current===draft){
          select(current.photo);
          message.textContent=error.message;
        }
      }finally{
        if(current===draft) fields.disabled=false;
      }
    });
    document.getElementById("btnClearSalePhoto").onclick=()=>select(null);
    document.getElementById("btnCancelSalePhoto").onclick=()=>dialog.close();
    apply.onclick=()=>{
      draft.onSelect(framedPhoto());
      dialog.close();
    };
    dialog.onclose=()=>{
      if(dialog.open) return;
      draft=null;
      releaseImages(dialog);
      options.replaceChildren();
      frame.replaceChildren();
      pointers.clear();
    };

    return ({title,hint,choices,original,onSelect})=>{
      draft={original,onSelect};
      document.getElementById("salePhotoTitle").textContent=title;
      document.getElementById("salePhotoHint").textContent=hint;
      fields.disabled=false;
      releaseImages(options);
      options.replaceChildren();
      document.getElementById("saleLotGallery").hidden=!choices.length;
      for(const {photo,label,alt} of choices){
        const button=document.createElement("button");
        button.type="button";
        button.dataset.lotPhoto=photo.id;
        button.append(thumbnail(photo,alt));
        if(label){
          const tag=document.createElement("span");
          tag.textContent=label;
          button.append(tag);
        }
        button.onclick=()=>select(photo);
        options.append(button);
      }
      select(original);
      dialog.showModal();
      dialog.scrollTop=0;
    };
  }

  const openPicker=createPhotoPicker();

  function lotChoices(photos=[],colors=[]){
    const choices=photos.map((photo,index)=>({
      photo,label:index?"":"Portada",alt:index?"Foto "+(index+1)+" del lote":"Portada del lote"
    }));
    for(const {color,foto} of colors){
      const same=choices.find(choice=>choice.photo.id===foto.id);
      if(!same) choices.push({photo:foto,label:color,alt:"Foto de "+color});
      else if(!same.label) same.label=color;
    }
    return choices;
  }
  function chooseColorPhoto({color,photos,original,onSelect}){
    openPicker({
      title:"Foto del color",hint:color||"Elegí una foto de este color.",
      choices:lotChoices(photos),original,onSelect
    });
  }

  function createSaleDetails(container){
    container.append(document.getElementById("saleDetailFields").content.cloneNode(true));
    const button=container.querySelector("[data-sale-photo]");
    const color=container.querySelector("[data-sale-color]");
    const size=container.querySelector("[data-sale-size]");
    const picker=GastosVariants.createPicker(container.querySelector(".variantPicker"),()=>{
      for(const input of [color,size]) input.closest("label").hidden=!picker?.manual;
      suggestPhoto();
    });
    let current={}, selected=null, chosen=false;
    // La foto del color se propone sola, pero no reemplaza una elegida a mano.
    function suggestPhoto(){
      if(chosen) return;
      const photo=picker.picked?GastosVariants.colorPhoto(current,picker.picked.color):null;
      if(photo!==selected) setPhoto(photo);
    }
    function setPhoto(photo){
      selected=photo;
      releaseImages(button);
      button.querySelector("img")?.remove();
      if(photo) button.prepend(thumbnail(photo,""));
      button.querySelector("span").textContent=photo?"Cambiar":"Foto";
      button.setAttribute("aria-label",photo?"Cambiar foto de la venta":"Elegir foto de la venta");
    }
    button.onclick=()=>openPicker({
      title:"Foto de la venta",hint:"Elegí la foto de la unidad vendida. La portada del lote se mantiene.",
      choices:lotChoices(current.fotos,current.fotosColor),original:selected,
      onSelect(photo){chosen=true;setPhoto(photo);}
    });
    return {
      reset(lot={},sale={}){
        current=lot;
        chosen=!!sale.id||!!sale.foto&&sale.foto.id!==GastosVariants.colorPhoto(lot,sale.color)?.id;
        color.value=sale.color??"";
        size.value=sale.talle??"";
        setPhoto(sale.foto??null);
        picker.reset(lot,sale);
      },
      // Unidades que se pueden vender de lo elegido, o null si solo limita el lote.
      get available(){return picker.available;},
      get missing(){return picker.missing;},
      get picked(){return picker.picked;},
      read(){
        const details={}, variant=picker.picked;
        const name=variant?variant.color:color.value.trim(), talle=variant?variant.talle:size.value.trim();
        if(selected) details.foto=selected;
        if(name) details.color=name;
        if(talle) details.talle=talle;
        return details;
      }
    };
  }

  function createEditor(container,saveButton){
    container.append(document.getElementById("photoFields").content.cloneNode(true));
    const fields=container.querySelector("fieldset");
    const grid=fields.querySelector(".photoGrid");
    const message=fields.querySelector(".photoMessage");
    let photos=[], generation=0;

    function render(){
      releaseImages(grid);
      grid.replaceChildren();
      fields.querySelector(".photoLabel").textContent=photos.length
        ?"Tocá una foto para ampliarla"
        :container.id==="rentPhotos"?"Fotos (opcional)":"Agregar fotos";
      fields.querySelector(".photoCount").textContent=photos.length+" / "+photoLimit;
      fields.querySelector(".photoSources").hidden=photos.length>=photoLimit;
      photos.forEach((photo,index)=>{
        const tile=document.createElement("div");
        const enlarge=document.createElement("button");
        enlarge.type="button";
        enlarge.className="photoPreview";
        enlarge.append(thumbnail(photo,"Ampliar foto "+(index+1)));
        if(!index){
          const label=document.createElement("span");
          label.textContent="Portada";
          enlarge.append(label);
        }
        enlarge.onclick=()=>viewPhoto(photos,index,chosen=>{
          const [cover]=photos.splice(chosen,1);
          photos.unshift(cover);
          render();
          grid.querySelector("button").focus();
        });
        const remove=document.createElement("button");
        remove.type="button";
        remove.dataset.removePhoto="";
        remove.setAttribute("aria-label","Quitar foto "+(index+1));
        remove.innerHTML='<svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>';
        remove.onclick=()=>{
          photos.splice(index,1);
          message.textContent="";
          render();
          (grid.children[index]?.querySelector("button")||fields.querySelector(".galleryButton")).focus();
        };
        tile.append(enlarge,remove);
        grid.append(tile);
      });
    }

    function reset(initial=[]){
      generation++;
      photos=initial.slice();
      fields.disabled=saveButton.disabled=false;
      message.textContent="";
      render();
    }

    async function addFiles(input){
      const files=Array.from(input.files);
      input.value="";
      if(!files.length||fields.disabled) return;
      const token=generation;
      const remaining=photoLimit-photos.length;
      fields.disabled=saveButton.disabled=true;
      message.textContent="Preparando fotos…";
      let warning="";
      // Una por vez para no decodificar varias fotos de cámara en memoria.
      for(const file of files.slice(0,remaining)){
        try{
          const photo=await preparePhoto(file);
          if(token!==generation) return;
          photos.push(photo);
        }catch(error){
          if(token!==generation) return;
          warning=error.message;
        }
      }
      if(files.length>remaining) warning+=" El máximo es de "+photoLimit+" fotos por producto.";
      message.textContent=warning;
      fields.disabled=saveButton.disabled=false;
      render();
    }
    bindSources(container,addFiles,true);
    reset();
    return {
      reset,
      get photos(){return photos.slice();},
      set locked(value){fields.disabled=value;}
    };
  }

  globalThis.GastosPhotos={createEditor,photoButton,thumbnail,viewPhoto,releaseImages,createSaleDetails,saleThumbnail,chooseColorPhoto};
})();
