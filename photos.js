(() => {
  "use strict";

  const {photoLimit,photoMaxSide,photoMaxBytes}=GastosStorage;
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
      button.append(photoImage(photos[0],""));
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

  function viewPhoto(photos,index,setCover){
    const prev=document.getElementById("prevPhoto"), next=document.getElementById("nextPhoto");
    const cover=document.getElementById("makeCover");
    function show(step){
      index=(index+step+photos.length)%photos.length;
      const label="Foto "+(index+1)+" de "+photos.length;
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
        enlarge.append(photoImage(photo,"Ampliar foto "+(index+1)));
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
    for(const input of fields.querySelectorAll('input[type="file"]')){
      input.previousElementSibling.onclick=()=>input.click();
      input.onchange=()=>addFiles(input);
    }
    reset();
    return {
      reset,
      get photos(){return photos.slice();},
      set locked(value){fields.disabled=value;}
    };
  }

  globalThis.GastosPhotos={createEditor,photoButton,releaseImages};
})();
