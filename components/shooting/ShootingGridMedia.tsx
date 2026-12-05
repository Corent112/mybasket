"use client";

import { useRef, useState } from "react";
import { shootingGridImages, shootingGridSchemaForImage } from "@/lib/shooting-grid-media";

export default function ShootingGridMedia({ grid, onEdit, compact = false }: {
  onEdit?: (imageIndex: number) => void;
  grid: { court_schema_url?: string | null; court_schema_data?: unknown; movement_video_url?: string | null };
  compact?: boolean;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [activeImage, setActiveImage] = useState<{ src: string; label: string } | null>(null);
  const images = shootingGridImages(grid);
  if (!images.length && !grid.movement_video_url) return null;
  return <section aria-label="Vidéo et schémas de la grille" style={{display:"grid",gap:12,margin:compact?"10px 0":"16px 0"}}>
    {grid.movement_video_url && <div><strong>Vidéo de la grille</strong><video src={grid.movement_video_url} controls playsInline preload="metadata" style={{display:"block",width:"100%",maxHeight:340,background:"#111",borderRadius:12,marginTop:8}} /></div>}
    {!!images.length && <div>
      {!compact&&<strong>Schémas de la grille ({images.length})</strong>}
      <div style={{display:"grid",gridTemplateColumns:compact?"repeat(2,minmax(0,1fr))":"repeat(auto-fit,minmax(min(100%,240px),1fr))",gap:8,marginTop:8}}>
        {images.map((image,index)=>{
          const schema = shootingGridSchemaForImage(grid,image);
          const label = `Schéma ${index+1}`;
          const thumbnail = <img src={image} alt={label} loading="lazy" style={{display:"block",width:"100%",maxHeight:compact?105:340,objectFit:"contain",background:"#fbf7f3",borderRadius:8,border:"1px solid #eadfd9"}} />;
          return <figure key={image} style={{margin:0}}>
            {schema && onEdit ? <button type="button" aria-label={`Modifier le schéma ${index+1} dans Plaquette`} onClick={()=>onEdit(index)} style={{display:"block",width:"100%",padding:0,border:0,background:"transparent",cursor:"pointer"}}>{thumbnail}</button>
              : <button type="button" aria-label={`Agrandir le schéma ${index+1}`} onClick={()=>{
                setActiveImage({src:image,label});
                viewer.current?.showModal();
              }} style={{display:"block",width:"100%",padding:0,border:0,background:"transparent",cursor:"zoom-in"}}>{thumbnail}</button>}
            <figcaption style={{display:"grid",justifyItems:"start",gap:5,fontSize:12,marginTop:4}}>
              {label}
              {schema && onEdit && <button type="button" onClick={()=>onEdit(index)}
                aria-label={`Modifier le schéma ${index+1} dans Dessin`}
                style={{padding:"5px 8px",border:"1px solid #e4cdd3",borderRadius:7,background:"#fff",color:"#6b1a2c",fontSize:12,fontWeight:700,cursor:"pointer"}}>
                Modifier le schéma
              </button>}
            </figcaption>
          </figure>;
        })}
      </div>
    </div>}
    <dialog ref={viewer} aria-label="Aperçu du schéma" style={{maxWidth:"min(92vw,960px)",border:"1px solid #eadfd9",borderRadius:14,padding:12}}>
      <form method="dialog" style={{display:"flex",justifyContent:"flex-end",marginBottom:8}}><button type="submit">Fermer</button></form>
      {activeImage && <img src={activeImage.src} alt={activeImage.label} style={{display:"block",maxWidth:"100%",maxHeight:"75vh",objectFit:"contain"}}/>}
    </dialog>
  </section>;
}
