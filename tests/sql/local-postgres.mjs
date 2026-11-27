import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const container=process.env.VSV_SQL_CONTAINER;
if(!container)throw Error('Lancer via scripts/test-sql.sh');
export const sqlString=value=>"'"+String(value).replaceAll("'","''")+"'";
export const json=value=>sqlString(JSON.stringify(value))+'::jsonb';
export async function query(sql){
  try{
    const {stdout}=await exec('docker',['exec','-i',container,'psql','-U','postgres','-XqAt','-v','ON_ERROR_STOP=1','-c',sql],
      {maxBuffer:16*1024*1024});
    return stdout.trim();
  }catch(error){throw Error(error.stderr||error.message);}
}
export const rpc=async(actor,p)=>JSON.parse(await query(`select public.vsv_association(${sqlString(actor)},${json(p)})`));
export const canEdit=async actor=>(await query(`select public.vsv_association_can_edit_ag(${sqlString(actor)})`))==='t';
export const send=(actor,op,input={})=>rpc(actor,{op,request:crypto.randomUUID(),...input});
