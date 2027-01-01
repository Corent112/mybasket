"use client";
import { useEffect,useMemo,useState } from "react"; import {createClient} from "@/lib/supabase/client"; import {PLAYER_BASKET_CRITERIA,PLAYER_CHARACTER_CRITERIA,average} from "@/lib/development-profile";
import { latestProfileRatings, type ProfileAssessment } from "@/lib/player-profile-radar";
import { BASKET_PROFILE_CRITERIA, CHARACTER_PROFILE_CRITERIA } from "@/lib/development-profiling";
type Row=ProfileAssessment & {id:string;assessment_date:string;category:'basket'|'character';note:string|null};
export default function PlayerProfilingTab({teamId,playerId,playerName}:{teamId:string;playerId:string;playerName:string}){const supabase=useMemo(()=>createClient(),[]);const [rows,setRows]=useState<Row[]>([]);const [ratings,setRatings]=useState<Record<string,number>>({});const [notes,setNotes]=useState({strengths:'',development_areas:'',current_objective:''});const [saving,setSaving]=useState(false);
 const [message,setMessage]=useState("");
 useEffect(()=>{void load()},[teamId,playerId]); // eslint-disable-line react-hooks/exhaustive-deps
 async function load(){
   const {data:{user}}=await supabase.auth.getUser();
   if(!user)return;
   const [assessments,profileNotes]=await Promise.all([
     supabase.from('player_profile_assessments').select('*').eq('player_id',playerId).eq('team_id',teamId)
       .order('assessment_date',{ascending:false}).order('created_at',{ascending:false}).order('id',{ascending:false}),
     supabase.from('player_profile_notes').select('*').eq('player_id',playerId).eq('user_id',user.id).maybeSingle(),
   ]);
   if(assessments.error || profileNotes.error){
     setMessage("Impossible de charger le profilage du joueur.");
     return;
   }
   const history: Row[]=assessments.data ?? [];
   const latest=latestProfileRatings(history);
   const fields=[...BASKET_PROFILE_CRITERIA,...CHARACTER_PROFILE_CRITERIA].map(({key,label})=>[
     label.replaceAll("’","'"),latest.get(key) ?? 0,
   ]);
   setRows(history.filter(row=>row.criterion && row.rating));
   setRatings(Object.fromEntries(fields));
   const note=profileNotes.data;
   setNotes({strengths:note?.strengths??'',development_areas:note?.development_areas??'',current_objective:note?.current_objective??''});
 }
 async function save(){
   setSaving(true);
   setMessage("");
   try {
     const {data:{user}}=await supabase.auth.getUser();
     if(!user)throw new Error("Reconnecte-toi pour enregistrer l’évaluation.");
     const {error:notesError}=await supabase.from('player_profile_notes').upsert({
       user_id:user.id,team_id:teamId,player_id:playerId,...notes,updated_at:new Date().toISOString(),
     },{onConflict:'user_id,player_id'});
     if(notesError)throw new Error("Impossible d’enregistrer les commentaires.");
     const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Paris"}).format(new Date());
     const criteria=[
       ...PLAYER_BASKET_CRITERIA.map(criterion=>({category:'basket',criterion})),
       ...PLAYER_CHARACTER_CRITERIA.map(criterion=>({category:'character',criterion})),
     ];
     const inserts=criteria.filter(({criterion})=>ratings[criterion]).map(({category,criterion})=>({
       user_id:user.id,team_id:teamId,player_id:playerId,assessment_date:date,category,criterion,rating:ratings[criterion],
     }));
     if(inserts.length){
       const {error}=await supabase.from('player_profile_assessments').insert(inserts);
       if(error)throw new Error("Commentaires enregistrés. Impossible d’enregistrer les notes chiffrées.");
     }
     setMessage("Profilage enregistré.");
     await load();
   }catch(error){
     setMessage(error instanceof Error ? error.message : "Impossible d’enregistrer le profilage.");
   }finally{
     setSaving(false);
   }
 }
 const basket=PLAYER_BASKET_CRITERIA.map(c=>ratings[c]||0);const char=PLAYER_CHARACTER_CRITERIA.map(c=>ratings[c]||0);const top=[...PLAYER_BASKET_CRITERIA].map(c=>({c,v:ratings[c]||0})).filter(x=>x.v).sort((a,b)=>b.v-a.v).slice(0,3);const low=[...PLAYER_BASKET_CRITERIA].map(c=>({c,v:ratings[c]||0})).filter(x=>x.v).sort((a,b)=>a.v-b.v).slice(0,3);return <section className="prof"><header><div><span>PROFILAGE JOUEUR</span><h2>{playerName}</h2><p>Observation basket et comportementale · historique daté</p></div><div className="scores"><b>Basket {average(basket.filter(Boolean)).toFixed(1)}/5</b><b>Caractère {average(char.filter(Boolean)).toFixed(1)}/5</b></div></header><div className="grid"><ProfileBlock title="Profil basket" criteria={PLAYER_BASKET_CRITERIA} ratings={ratings} setRatings={setRatings}/><ProfileBlock title="Caractère / comportements observés" criteria={PLAYER_CHARACTER_CRITERIA} ratings={ratings} setRatings={setRatings}/></div><div className="grid notes"><label>Forces<textarea value={notes.strengths} onChange={e=>setNotes(n=>({...n,strengths:e.target.value}))}/></label><label>Axes de progression<textarea value={notes.development_areas} onChange={e=>setNotes(n=>({...n,development_areas:e.target.value}))}/></label><label>Objectif actuel<textarea value={notes.current_objective} onChange={e=>setNotes(n=>({...n,current_objective:e.target.value}))}/></label></div><div className="summary"><h3>Synthèse actuelle</h3><p><b>Forces :</b> {top.map(x=>x.c).join(', ')||'À renseigner'}</p><p><b>Axes prioritaires :</b> {low.map(x=>x.c).join(', ')||'À renseigner'}</p></div><div className="actions"><button onClick={save} disabled={saving}>{saving?'Enregistrement…':'Enregistrer une évaluation datée'}</button></div>{message && <p role="status">{message}</p>}{rows.length>0&&<div className="history"><h3>Historique récent</h3>{rows.slice(0,18).map(r=><div key={r.id}><span>{new Date(r.assessment_date+'T12:00:00').toLocaleDateString('fr-FR')}</span><b>{r.criterion}</b><em>{r.rating}/5</em></div>)}</div>}<style jsx>{`.prof{padding:8px 0}.prof header{display:flex;justify-content:space-between;gap:15px;align-items:center;margin-bottom:15px}.prof header span{color:#d4a24c;font-weight:950;font-size:11px}.prof h2{color:#6b1a2c;margin:3px 0}.prof p{margin:0;color:#8d7d75}.scores{display:flex;gap:8px}.scores b{background:#fff8ef;border:1px solid #eadccc;padding:9px 12px;border-radius:12px;color:#6b1a2c}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.notes{grid-template-columns:repeat(3,1fr);margin-top:14px}.notes label{font-weight:900;color:#6b1a2c}.notes textarea{width:100%;min-height:85px;margin-top:7px;border:1px solid #eadccc;border-radius:11px;padding:9px;box-sizing:border-box}.summary,.history{margin-top:14px;border:1px solid #efe2d5;border-radius:16px;padding:14px;background:#fffaf3}.summary h3,.history h3{margin:0 0 8px;color:#6b1a2c}.actions{display:flex;justify-content:flex-end;margin-top:12px}.actions button{background:#6b1a2c;color:#fff;border:0;border-radius:12px;padding:12px 18px;font-weight:950}.history>div{display:grid;grid-template-columns:100px 1fr auto;gap:10px;padding:7px 0;border-top:1px solid #efe8e1}.history>div:first-of-type{border-top:0}.history span{color:#8c7e77}.history em{font-style:normal;color:#d4a24c;font-weight:950}@media(max-width:900px){.grid,.notes{grid-template-columns:1fr}.prof header{align-items:flex-start;flex-direction:column}}`}</style></section>}
function ProfileBlock({title,criteria,ratings,setRatings}:{title:string;criteria:readonly string[];ratings:Record<string,number>;setRatings:any}){return <div className="block"><h3>{title}</h3>{criteria.map(c=><div className="line" key={c}><span>{c}</span><div>{[1,2,3,4,5].map(n=><button key={n} className={n<=(ratings[c]||0)?'on':''} onClick={()=>setRatings((r:any)=>({...r,[c]:n}))}>{n}</button>)}</div><b>{ratings[c]||'—'}</b></div>)}<style jsx>{`.block{border:1px solid #eee2d6;border-radius:16px;padding:14px;background:#fff}.block h3{color:#6b1a2c;margin:0 0 10px}.line{display:grid;grid-template-columns:minmax(140px,1fr) auto 28px;align-items:center;gap:8px;padding:7px 0;border-top:1px solid #f2ebe5}.line:first-of-type{border-top:0}.line span{font-weight:800;color:#403638}.line>div{display:flex;gap:4px}.line button{width:29px;height:29px;border:1px solid #eadccc;background:#fff;border-radius:8px;color:#6b1a2c;font-weight:900}.line button.on{background:#6b1a2c;color:#fff}.line>b{color:#d4a24c;text-align:right}`}</style></div>}
