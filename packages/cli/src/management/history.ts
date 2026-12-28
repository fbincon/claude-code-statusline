/** Explicit cleanup of owned completed records; reviews never repair history. */
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import * as fs from 'node:fs';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import { resolvedPath } from '@fbincon/statusline-platform/commands';
import type { PackageCleanupReview } from '@fbincon/statusline-core/contracts/ui';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { revision } from '@fbincon/statusline-platform/hash';
import { processAlive } from '@fbincon/statusline-platform/processes';
import { lock, isLinkOrReparse } from '@fbincon/statusline-platform/files';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { pending } from '../recovery/journal.js';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { safeTarget } from '../integration/paths.js';
import { createStorage } from '../config/storage.js';
import { assertLayoutWritable } from '../config/layout.js';
import { packageHistoryEntries, readOperation, pendingPath, operationPath } from './store.js';
import { readExecution, executionStatus, executionFolder } from './execution.js';
import type { InspectionContext } from './inspection.js';
export function reviewHistory(context:InspectionContext,prefix:string,offset=0,all=false):PackageCleanupReview {
    if(!Number.isSafeInteger(offset)||offset<0)throw new PackageError('arguments');
    const directory=context.configDir,inputs:unknown[]=[prefix,resolvedPath(context.origin)],rows:PackageCleanupReview['rows']=[];
    let uncertain=false;const referenced=new Set<string>(),previous=new Set<string>();
    try {
        if(pending(directory).length)uncertain=true;
        for(const {path} of packageHistoryEntries(directory,'installations')){
            const value=JSON.parse(readPrivateState(path,1024*1024).toString('utf8'));inputs.push([path,value]);
            if(value.schema_version!==1||typeof value.transaction!=='string'||!value.current?.version)throw new PackageError('journal');
            referenced.add(value.transaction);if(value.previous)previous.add(JSON.stringify([value.previous.prefix,value.previous.version,value.previous.inventory_sha256]));
        }
        // Queued workers can reference an existing snapshot before they create
        // their own package transaction. Protect that input under the same lock.
        const executions = packageHistoryEntries(directory,'executions');
        for(const {name:id} of executions){
            const record=readExecution(directory,id),status=executionStatus(directory,id);
            if(status.state!=='complete'||status.running!==false){
                if(record.request.backup_id)referenced.add(record.request.backup_id);
                if(status.transaction_id)referenced.add(status.transaction_id);
            }
        }
        let selectedPending:string|null=null;
        if(fs.existsSync(pendingPath(prefix))){const path=pendingPath(prefix);safeTarget(prefix,path);const marker=JSON.parse(readPrivateState(path,65536).toString('utf8'));inputs.push(marker);if(marker.configDir!==directory||marker.prefix!==prefix)throw new PackageError('journal');selectedPending=marker.id;}
        for(const {name:id,path:folder} of packageHistoryEntries(directory,'transactions')){
            const path=join(folder,'operation.json');safeTarget(directory,path);
            const raw=JSON.parse(readPrivateState(path,1024*1024).toString('utf8')),operation=readOperation(directory,raw.prefix,id);inputs.push([path,operation]);
            if(operation.prefix!==prefix)continue;
            const reasons:string[]=[];
            if(operation.stage!=='complete')reasons.push('pending');
            if(operation.executors?.some(p=>processAlive(p.pid,p.token)!==false))reasons.push('running');
            if(operation.id===selectedPending)reasons.push('pending');
            if(referenced.has(id))reasons.push('current');
            if(operation.after&&previous.has(JSON.stringify([operation.after.prefix,operation.after.version,operation.after.inventory_sha256])))reasons.push('previous');
            rows.push({id,version:operation.version,removable:!reasons.length,reasons});
        }
        for(const {name:id,path} of executions){
            const record=readExecution(directory,id),status=executionStatus(directory,id);inputs.push([path,record,status.running]);
            if(status.prefix!==prefix)continue;
            const reasons:string[]=[];
            if(status.running!==false)reasons.push('running');if(status.state!=='complete')reasons.push('pending');const active=relative(join(executionFolder(directory,id),'runner'),resolvedPath(context.origin));if(!record.detached||!isAbsolute(active)&&active!=='..'&&!active.startsWith('..'+sep))reasons.push('attached');
            rows.push({id,version:record.review.target,removable:!reasons.length,reasons});
        }
    }catch{uncertain=true;}
    if(uncertain)for(const row of rows){row.removable=false;row.reasons.push('uncertain');}
    return {version:1,revision:revision([inputs,uncertain]),prefix,offset,total:rows.length,uncertain,rows:all?rows:rows.slice(offset,offset+16)};
}
/** Never traverse a link, special file or an unrecognized top-level artifact. */
function ownedTree(directory:string,path:string,execution:boolean):void {
    const allowed=new Set(execution?['execution.json','detached.json','runner','.claim']:['operation.json','target.tgz','snapshot','recovery-runner']);
    const pending=[path];let entries=0;
    while(pending.length){const current=pending.pop()!;safeTarget(directory,current);if(isLinkOrReparse(current))throw new PackageError('journal');const stat=fs.lstatSync(current);if(!stat.isFile()&&!stat.isDirectory())throw new PackageError('journal');if(++entries>32768)throw new PackageError('journal');if(stat.isDirectory())for(const name of fs.readdirSync(current)){if(current===path&&!allowed.has(name))throw new PackageError('journal');pending.push(join(current,name));}}
}
export function cleanupHistory(context:InspectionContext,prefix:string,expected:unknown,ids:unknown):PackageCleanupReview {
    if(typeof expected!=='string'||!Array.isArray(ids)||!ids.length||ids.length>16||ids.some(id=>typeof id!=='string'||!/^(?:pkg|execution)-[0-9a-f-]{36}$/u.test(id)))throw new PackageError('arguments');
    const release=lock(join(prefix,FILE_RULES['prefix-lock'].path),true);
    try{return createStorage().lock(context.configDir,()=>{
        assertLayoutWritable(context.configDir);
        const review=reviewHistory(context,prefix,0,true);
        if(review.revision!==expected||review.uncertain||ids.some(id=>!review.rows.some(row=>row.id===id&&row.removable)))throw new PackageError('conflict');
        const paths=ids.map(id=>id.startsWith('execution-')?executionFolder(context.configDir,id):dirname(operationPath(readOperation(context.configDir,prefix,id))));
        paths.forEach((path,i)=>ownedTree(context.configDir,path,ids[i].startsWith('execution-')));
        for(const path of paths){
            removeTree(path);
            if(fs.lstatSync(path,{throwIfNoEntry:false}))throw new PackageError('journal');
        }
        return reviewHistory(context,prefix);
    });}finally{release();}
}
