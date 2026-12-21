// OpenLoad Linux 0.5 • Planilla de macros de escritorio
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 OpenLoad contributors
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
//
// Ubuntu/Debian: sudo apt install gjs gir1.2-gtk-3.0 xdotool
// Iniciar: gjs OpenLoad.js     Pruebas: gjs OpenLoad.js --test
// Más pruebas: botón «Autoprueba» en una sesión local X11 con xdotool.
// Para usar archivos .js descargados sin extensión .txt, ajustá el nombre.
// Es un programa independiente. Sin conexiones de red ni telemetría.
// Usar primero con el formulario de prueba. El envío real requiere X11.
// No detecta la validación de datos ni confirma que el destino guardó cambios.
'use strict';
const MAXROW = 20000, MAXCOL = 104, MAXCELL = 4096;
function check(ok, detail) { if (!ok) throw new Error(detail); }
function col(n) {
    let s = '';
    for (n++; n; n = Math.floor((n-1)/26)) s = String.fromCharCode(65+(n-1)%26) + s;
    return s;
}
function cell(row, column) { return col(column)+(row+1); }

// DataLoad Classic. Solo se leen las secciones de texto que necesitamos.
// No se interpreta código, formato, controles de protección ni el destino original.
function parseDld(source) {
    const text=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    check(text.length<24000000 && !text.includes('\0'),'Se espera un .dld de texto UTF-8 de hasta 24 MB.');
    const parts=Object.create(null), stack=[];
    const grids=[];
    const sections=['delays','data','other','options','header','commands','hdrgrid','ftrgrid','format'];
    for(const line of text.split('\n')) {
        const mark=/^(begin|end)([a-z]+)$/i.exec(line);
        if(mark && sections.includes(mark[2].toLowerCase()) &&
           (!stack.length || stack[stack.length-1]!=='data' || /^enddata$/i.test(line))) {
            const tag=mark[2].toLowerCase();
            if(mark[1].toLowerCase()==='begin') {
                if (!stack.length) {
                    check(!parts[tag],'Sección repetida en el archivo: '+tag);
                    parts[tag]=[];
                } else check(stack.length===1 && /^(hdrgrid|ftrgrid)$/.test(stack[0]) && tag==='data','Estructura anidada no admitida.');
                stack.push(tag);
            } else check(stack.pop()===tag,'Secciones .dld fuera de orden.');
        } else if(stack.length===1) {
            if(['other','options','delays','commands','data'].includes(stack[0]))
                parts[stack[0]].push(line);
        } else if(stack.length===2 && line.replace(/\t/g,'')) {
            if(!grids.includes(stack[0])) grids.push(stack[0]);
        } else if(!stack.length && line.trim()) {
            throw new Error('Formato .dld desconocido. Hay contenido fuera de las secciones.');
        }
    }
    check(!stack.length && parts.data && parts.data.length,'La grilla principal no existe, está vacía o quedó incompleta.');
    const field=(part,key)=>{
        const l=(parts[part]||[]).find(v=>v.indexOf(key+'=')===0);
        return l?l.slice(key.length+1).trim():'';
    };
    const group=field('other','CommandGroup');
    const table=parts.commands||[], columns=(table[0]||'').split('\t');
    const index=columns.findIndex((s,i)=>i>0 && !!group && s.trim().toLowerCase()===group.toLowerCase());
    const bindings=Object.create(null);
    for (const line of table.slice(1)) {
        if(!line)continue;
        const items=line.split('\t'), token=items[0].toUpperCase();
        if(!/^(\*?[A-Z][A-Z0-9_]{0,39})$/.test(token))continue;
        check(!Object.prototype.hasOwnProperty.call(bindings,token),'Comando repetido en el .dld.');
        bindings[token]=index>0?(items[index]||''):'';
    }
    const rows=parts.data.map((line,i)=>{
        check(i<MAXROW,'El archivo supera las 20.000 filas.');
        const cells=line.split('\t');
        check(cells.length<=MAXCOL,'La fila '+(i+1)+' supera las 104 columnas.');
        for(let c=0;c<cells.length;c++) {
            const v=cells[c];
            check(v.length<=MAXCELL&&!/[\u0000-\u001f\u007f\ufffd]|%(?:CR|LF|TAB)%/i.test(v),
                  'Codificación o valor no admitido en '+cell(i,c)+'. No se modificó la planilla.');
        }
        return cells;
    });
    const ms=(k,fallback)=>{
        const raw=field('delays',k).replace(',','.');
        return /^\d+(\.\d+)?$/.test(raw)?Math.round(Number(raw)*1000):fallback;
    };
    const lag=ms('CellDelay',300), speed=Number(field('delays','KeyHold'))||30;
    const dld={group,bindings,extraGrids:grids.length>0};
    return {rows,dld,options:{lag,speed,mode:/^(1|true)$/i.test(field('options','AutoTab'))?1:0,step:false}};
}
function dldKey(value,extra,dld) {
    const token=value.toUpperCase();
    if(!dld || !Object.prototype.hasOwnProperty.call(dld.bindings,token) || extra[token])
        return command(value,extra);
    const def=dld.bindings[token];
    if(!def || typeof def!=='string'|| !def.startsWith('\\')) return ['blocked',token];
    try {return keySeries(def.slice(1));}
    catch(e) {return ['blocked',token];}
}
function dldSummary(doc) {
    const {rows,dld,options}=doc;
    const counts=Object.create(null);
    let dataRows=0,waitRows=0,cols=0,used=0,steps=0,clicks=0;
    const extra=aliases('');
    for(const row of rows) {
        let hasData=false,onlyWait=true,n=0;
        cols=Math.max(cols,row.length);
        for(let c=0;c<row.length;c++) {
            const s=row[c]; if(!s)continue;
            used=Math.max(used,c+1); n++;
            let task;
            try {task=dldKey(s,extra,dld);}catch(e){task=['blocked','(otro)'];}
            if(!task)continue;
            const [kind,val]=task;
            if(kind==='text')hasData=true;
            if(kind==='mouse')clicks++;
            if(kind!=='wait')onlyWait=false;
            if(kind==='blocked')counts[val]=(counts[val]||0)+1;
            steps+=kind==='series'?val.length:1;
            if(kind==='text'&&options.mode===1)steps++;
        }
        if(hasData)dataRows++;
        if(n&&onlyWait)waitRows++;
    }
    return {rows:rows.length,dataRows,waitRows,columns:cols,usedColumns:used,steps,clicks,
            group:dld.group,unresolved:counts,extraGrids:dld.extraGrids,lag:options.lag,keyHold:options.speed,autoTab:options.mode===1};
}
function dldReport(info) {
    const list=Object.keys(info.unresolved).map(k=>k+' × '+info.unresolved[k]);
    return ['Grupo: '+(info.group||'sin grupo')+' · '+info.rows+' filas · '+info.columns+' columnas ('+info.usedColumns+' con contenido)',
            info.dataRows+' filas con datos · '+info.waitRows+' de espera · '+info.clicks+' comandos de mouse',
            'Pausa entre celdas: '+info.lag+' ms · TAB automático: '+(info.autoTab?'sí':'no'),
            list.length?'Sin asignación válida: '+list.join(', ')+'. No se enviarán filas con esos comandos.':'No se detectaron comandos pendientes.',
            info.extraGrids?'Hay acciones de cabecera o pie no admitidas. Envío bloqueado.':'',
            info.unresolved['*ER']?'*ER figura como borrado de registro. No se asignó ninguna tecla automáticamente.':'',
            'El archivo original queda intacto. No se importa la ventana de destino. Confirmá las coordenadas y los tiempos antes de usar otra aplicación.'
           ].filter(Boolean).join('\n');
}
function readDld(path) {
    const {GLib}=imports.gi;
    const [ok,b]=GLib.file_get_contents(path);
    check(ok&&b.length<24000000,'Archivo vacío, inaccesible o demasiado grande.');
    return parseDld(imports.byteArray.toString(b));
}

function delimiter(data) {
    const choices=['\t',';',','];
    const counts=choices.map(()=>0);
    let quote=false;
    for(let i=0;i<data.length;i++) {
        const c=data[i];
        if(c==='"') {
            if(quote && data[i+1]==='"') i++;
            else quote=!quote;
        } else if(!quote) {
            if(c==='\n') break;
            const ix=choices.indexOf(c);
            if(ix>=0) counts[ix]++;
        }
    }
    return counts[0]?'\t':counts[1]?';':',';
}
function parseGrid(source, sep) {
    let data = source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    check(data.length < 12000000,'El archivo supera el límite de 12 millones de caracteres.');
    if (!sep) {
        const heading=data.match(/^sep=([;,\t])\n/i);
        if (heading) {sep=heading[1];data=data.slice(heading[0].length);}
        else sep=delimiter(data);
    }
    let rows = [], row = [], v = '', quoted = false, closed = false;
    for (let i=0; i <= data.length; i++) {
        const c = data[i];
        if (quoted) {
            if (c === '"' && data[i+1] === '"') { v += '"'; i++; }
            else if (c === '"') { quoted=false; closed=true; }
            else { check(c !== undefined,'Comillas sin cerrar.'); v += c; }
        } else if (c === undefined || c === '\n' || c === sep) {
            if (c === undefined && !row.length && !v && !closed) break;
            check(row.length < MAXCOL && rows.length < MAXROW,'Máximo 20.000 filas y 104 columnas.');
            check(v.length <= MAXCELL && !/[\x00-\x1f\x7f]/.test(v),
                cell(rows.length,row.length)+': valor demasiado largo o con tabulador/salto de línea interno.');
            row.push(v); v=''; closed=false;
            if (c !== sep) { rows.push(row); row=[]; }
        } else if (c === '"' && !v.length && !closed) quoted=true;
        else { check(!closed,'Hay caracteres fuera de las comillas.'); v += c; }
    }
    return rows;
}
function dump(rows, sep) {
    return rows.map(row=>Array.from(row, s=>{
        s=s||'';
        return s.includes(sep) || /["\r\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
    }).join(sep)).join('\n')+'\n';
}
const keys = {
    TAB:'Tab', ENT:'Return', ENTER:'Return', RETURN:'Return', '*ENT':'Return',
    '*TAB':'Tab', '*DN':'Down', '*DOWN':'Down', '*UP':'Up', '*LEFT':'Left', '*RIGHT':'Right',
    '*HOME':'Home', '*END':'End','*PGUP':'Page_Up','*PGDN':'Page_Down',
    '*DEL':'Delete', '*INS':'Insert', '*BS':'BackSpace', '*ESC':'Escape',
    '*BT':'shift+Tab','*SPACE':'space','*BACKTAB':'shift+Tab'
};
function combo(value) {
    const synonyms = {enter:'Return',ent:'Return',return:'Return',tab:'Tab',esc:'Escape',
        escape:'Escape',bs:'BackSpace',bksp:'BackSpace',backspace:'BackSpace',back:'BackSpace',
        delete:'Delete',del:'Delete',insert:'Insert',ins:'Insert',space:'space',home:'Home',
        end:'End',pgup:'Page_Up',pgdn:'Page_Down',up:'Up',down:'Down',left:'Left',right:'Right'};
    const parts=value.toLowerCase().split('+');
    let k=parts.pop();
    check(parts.length<=3 && parts.every(p=>['ctrl','alt','shift'].includes(p)) &&
        new Set(parts).size===parts.length,'Modificadores de tecla inválidos.');
    if (Object.prototype.hasOwnProperty.call(synonyms,k)) k=synonyms[k];
    else if (/^f([1-9]|1\d|2[0-4])$/.test(k)) k=k.toUpperCase();
    else check(/^[a-z0-9]$/.test(k),'Tecla inválida. Usá por ejemplo CTRL+S, SHIFT+TAB o F4.');
    return parts.concat(k).join('+');
}
function aliases(source) {
    const out=Object.create(null);
    for (const line of source.split(/[\n;]/)) {
        if (!line.trim()) continue;
        const m=line.trim().match(/^(\*[a-z][a-z0-9_]*)\s*=\s*(\S+)$/i);
        check(m,'Atajo inválido. Ejemplo: *GUARDAR=CTRL+S');
        const name=m[1].toUpperCase();
        check(!keys[name] && !out[name] && !/^\*(SL|A[A-Z]$|F\d+$|ML$|MR$|DL$|CW$|KEY$|PROMPT$)/.test(name),'Atajo reservado o repetido: '+name);
        out[name]=combo(m[2]);
    }
    return out;
}
// Subconjunto de pulsaciones de Classic. No se evalúa texto como código.
function keySeries(src) {
    const result=[];
    check(src.length,'Faltan las teclas después de la barra.');
    let i=0;
    while(i<src.length) {
        let prefix='';
        while(i<src.length && '^%+'.includes(src[i])) {
            prefix+=({'^':'ctrl+','%':'alt+','+':'shift+'})[src[i++]];
        }
        let key,repeat=1;
        if(src[i]==='{') {
            const m=src.slice(i).match(/^\{([a-z0-9]+)(?: +([1-9]\d{0,2}))?\}/i);
            check(m,'Código de tecla incorrecto. Ejemplo: \\{DOWN 3}{ENTER}.');
            i+=m[0].length; key=m[1]; repeat=Number(m[2]||1);
        } else {
            key=src[i++];
            check(key && /^[a-zA-Z0-9~ ]$/.test(key),'Secuencia inválida. Usá teclas entre llaves o texto con apóstrofo.');
            if(key==='~') key='Enter';
            else if(key===' ') key='Space';
            else if(!prefix && /^[A-Z]$/.test(key)) prefix='shift+';
        }
        check(repeat<=100&&result.length+repeat<=256,'Máximo 100 repeticiones y 256 pulsaciones por celda.');
        const k=combo(prefix+key);
        for(let j=0;j<repeat;j++) result.push(k);
    }
    return result.length===1?['key',result[0]]:['series',result];
}
function command(s,extra) {
    if (!s) return null;
    check(!/[\x00-\x1f\x7f]/.test(s) && s.length<=MAXCELL,'Dato inválido.');
    if (s[0]==="'") return s.length>1 ? ['text',s.slice(1)] : null;
    const u=s.toUpperCase();
    if (keys[u] || extra[u]) return ['key',keys[u] || extra[u]];
    if (/^\*A[A-Z]$/.test(u)) return ['key','alt+'+s[2].toLowerCase()];
    if (/^\*F\d+$/.test(u)) return ['key',combo(s.slice(1))];
    let m=u.match(/^\*SL *(?:\((\d+(?:[.,]\d+)?)\)|(\d+(?:[.,]\d+)?))$/);
    if (m) {
        const ms=Math.round(Number((m[1]||m[2]).replace(',','.'))*1000);
        check(ms<=3600000,'Máximo una hora por espera.');
        return ['wait',ms];
    }
    m=s.match(/^\*KEY\(([^()]+)\)$/i);
    if (m) return ['key',combo(m[1])];
    if (s[0]==='\\') return keySeries(s.slice(1));
    m=s.match(/^\*(ML|MR|DL)\(\s*(\d{1,5})\s*,\s*(\d{1,5})\s*\)$/i);
    if(m) return ['mouse',{button:m[1].toUpperCase(),x:Number(m[2]),y:Number(m[3])}];
    m=s.match(/^\*?PROMPT\((.+)\)$/i);
    if (m) return ['prompt',m[1]];
    check(!/^(?:\*|\\|PROMPT\()/i.test(s),'Comando desconocido. Para escribir texto literal anteponé un apóstrofo.');
    return ['text',s];
}
function compile(rows,start,stop,defs,options={}) {
    const extra=aliases(defs), plan=[];
    check(start>=0 && stop>=start && stop<MAXROW,'Rango de filas inválido.');
    for(let r=start;r<=stop;r++) {
        const row=rows[r]||[];
        let last=row.length-1;
        while(last>=0 && !row[last]) last--;
        for(let c=0;c<=last;c++) {
            const pos=cell(r,c);
            function emit(kind,value) {
                check(plan.length<100000,'Demasiados pasos. Reducí el rango.');
                plan.push({pos,row:r,kind,value});
            }
            try {
                if(options.raw) {
                    const s=row[c]||'';
                    check(s.length<=MAXCELL&&!/[\x00-\x1f\x7f]/.test(s),'Texto no válido.');
                    if(s) emit('text',s);
                    if(c<last) emit('key','Tab');
                    continue;
                }
                const step=dldKey(row[c]||'',extra,options.dld);
                if(!step) continue;
                if(step[0]==='blocked'&&!options.preview)
                    throw new Error(step[1]+' sin combinación válida en el grupo seleccionado. Revisá la plantilla antes de enviar.');
                if(step[0]==='series') step[1].forEach(v=>emit('key',v));
                else emit(step[0],step[1]);
                if(options.autoTab && step[0]==='text') emit('key','Tab');
            } catch(e) {throw new Error(pos+' · '+e.message);}
        }
    }
    check(plan.length,'No hay datos en las filas elegidas.');
    return plan;
}
function parseWindowTree(id, source) {
    const ids=new Set([String(id)]);
    let inChildren=false;
    for(const line of String(source||'').split('\n')) {
        if(/^\s+\d+ child(?:ren)?:\s*$/.test(line)) { inChildren=true; continue; }
        if(!inChildren) continue;
        const m=line.match(/^\s+0x([0-9a-f]+)\b/i);
        if(m) ids.add(String(parseInt(m[1],16)));
    }
    return ids;
}
function belongsToWindow(winId, target) {
    return !!(target && winId && (winId===target.id || (target.family && target.family.has(winId))));
}
function readPointer(source) {
    const pick=k=>{
        const m=source.match(new RegExp('^'+k+'=(\\d+)$','m'));
        check(m,'No pude obtener la posición del puntero en X11.');
        return m[1];
    };
    return {id:pick('WINDOW'),x:Number(pick('X')),y:Number(pick('Y'))};
}
function checkPointer(p,target,x,y) {
    check(target && belongsToWindow(p.id,target) && p.x===x && p.y===y,
        'Se canceló el clic. Las coordenadas no coinciden con la ventana elegida.');
}
function checkFocus(target,active,focused) {
    check(target && active===target.id && (focused===target.focus || belongsToWindow(focused,target)),
        'Cambió la ventana activa o el foco. Envío detenido.');
}
function describe(a) {
    if (a.kind==='blocked') return 'BLOQUEADO · '+a.value+' sin asignación en este grupo';
    if (a.kind==='text') return 'Escribir '+JSON.stringify(a.value);
    if (a.kind==='key') return 'Tecla '+a.value;
    if (a.kind==='mouse') return ({ML:'Clic izquierdo',MR:'Clic derecho',DL:'Doble clic'})[a.value.button]+' en pantalla ('+a.value.x+', '+a.value.y+')';
    if (a.kind==='wait') return 'Esperar '+a.value+' ms';
    return 'Pedir confirmación · '+a.value;
}
function recordKey(key,shift,ctrl,alt) {
    if(!key)return null;
    const common={Tab:'TAB',ISO_Left_Tab:'TAB',Return:'ENT',KP_Enter:'ENT',
        Down:'*DN',Up:'*UP',Left:'*LEFT',Right:'*RIGHT',Home:'*HOME',End:'*END',
        Page_Up:'*PGUP',Page_Down:'*PGDN'};
    const normal=common[key]||(/^F(?:[1-9]|1[0-2])$/.test(key)?'*'+key:null);
    if(!ctrl&&!alt&&!shift)return normal;
    if(!ctrl&&!alt&&normal==='TAB')return '*BT';
    if(!normal && (!/^[A-Za-z0-9]$/.test(key)||(!ctrl&&!alt)))return null;
    if(ctrl&&!alt&&!shift&&/^[acvxz]$/i.test(key))return null;
    const name=normal?command(normal,aliases(''))[1].replace('Page_Up','PGUP').replace('Page_Down','PGDN'):key;
    return '*KEY('+(ctrl?'CTRL+':'')+(alt?'ALT+':'')+(shift?'SHIFT+':'')+name.toUpperCase()+')';
}
function testDld() {
    let n=0;
    function expect(ok) {check(ok,'Prueba DLD '+(n+1)+' falló.'); n++;}
    function rejects(fn){try {fn();return false;}catch(e){return true;}}
    const fixture=[
        'begindelays','CellDelay=0,5','KeyHold=50','enddelays',
        'beginother','CommandGroup=Demo','endother',
        'begindata','000123\t*SL 3\tENT\t*ER\t*ML(200,100)\t','\t*SL 3\t\t\t\t','enddata',
        'beginoptions','AutoTab=false','endoptions',
        'begincommands','Command\tDemo\tOther\tDescription',
        'ENT\t\\{ENTER}\t\\{ENTER}\tEnter','*ER\t\t\\{F6}\tErase record',
        '*RT\t\\{RIGHT}\t\tNext','endcommands',
        'beginhdrgrid','begindata','enddata','endhdrgrid',
        'beginftrgrid','begindata','enddata','endftrgrid',''
    ].join('\r\n');
    const doc=parseDld('\uFEFF'+fixture), summary=dldSummary(doc), dld=doc.dld;
    expect(doc.rows.length===2 && doc.rows[0].length===6);
    expect(doc.rows[0][0]==='000123');
    expect(summary.unresolved['*ER']===1 && !summary.extraGrids);
    expect(summary.clicks===1 && summary.waitRows===1 && summary.dataRows===1);
    expect(summary.lag===500 && summary.keyHold===50 && !summary.autoTab);
    const plan=compile(doc.rows,0,1,'',{dld,preview:true});
    expect(plan[1].kind==='wait'&&plan[1].value===3000);
    expect(plan[2].kind==='key'&&plan[2].value==='Return');
    expect(plan[3].kind==='blocked'&&plan[3].pos==='D1');
    expect(rejects(()=>compile(doc.rows,0,0,'',{dld})));
    expect(compile([['*RT']],0,0,'',{dld})[0].value==='Right');
    expect(compile(doc.rows,1,1,'',{dld})[0].pos==='B2');
    expect(compile(doc.rows,0,0,'*ER=F8',{dld})[3].value==='F8');
    expect(rejects(()=>compile(doc.rows,0,0,'',{dld:JSON.parse(JSON.stringify(dld))})));
    expect(rejects(()=>parseDld(fixture.replace('enddata',''))));
    expect(rejects(()=>parseDld('abc')));
    expect(rejects(()=>parseDld(fixture.replace('000123','\uFFFD'))));
    expect(parseDld(fixture.replace('beginhdrgrid\r\nbegindata','beginhdrgrid\r\nbegindata\r\nENT')).dld.extraGrids);
    expect(parseDld(fixture.replace('AutoTab=false','AutoTab=true')).options.mode===1);
    expect(dldSummary(parseDld(fixture.replace('CommandGroup=Demo','CommandGroup=Missing'))).unresolved.ENT===1);
    expect(!JSON.stringify(dld).includes('F6'));
    return n;
}
function removeAxes(grid,isRow,indices) {
    const keep=(_,i)=>!indices.has(i);
    return isRow?grid.filter(keep):grid.map(row=>row.filter(keep));
}
function testCore() {
    let n=0;
    function eq(x,y) { check(JSON.stringify(x)===JSON.stringify(y),'Prueba '+(n+1)+' falló: '+JSON.stringify(x)); n++; }
    function fails(f) { let failed=false; try { f(); } catch(e) { failed=true; } eq(failed,true); }
    let sample=parseGrid('a;b;c\n1;2;3\nx');
    eq(removeAxes(sample,false,new Set([0,2])),[['b'],['2'],[]]);
    eq(removeAxes(sample,true,new Set([0,2])),[['1','2','3']]);
    sample=removeAxes(sample,false,new Set([1]));
    eq(sample,[['a','c'],['1','3'],['x']]);
    sample=removeAxes(sample,true,new Set([0]));
    eq(sample,[['1','3'],['x']]);
    function parse(v) {return command(v,aliases(''));}
    eq(parseGrid('0001\tTAB\tÑ\r\n0002\t\tÁ\r\n','\t'),[['0001','TAB','Ñ'],['0002','','Á']]);
    eq(parseGrid('\uFEFF001;"a;b";"x""y"\n'),[['001','a;b','x"y']]);
    eq(parseGrid('a,b,\n'),[['a','b','']]);
    eq(parseGrid(dump([['0001','x"b','a;b']],';'),';'),[['0001','x"b','a;b']]);
    eq(cell(9,26),'AA10'); eq(cell(1,103),'CZ2');
    eq(parse('TAB'),['key','Tab']); eq(parse('ENT'),['key','Return']);
    eq(parse("'TAB"),['text','TAB']); eq(parse(''),null);
    eq(parse('*UP'),['key','Up']); eq(parse('*DN'),['key','Down']);
    eq(parse('*SL(0,25)'),['wait',250]); eq(parse('*SL2'),['wait',2000]);
    eq(parse('*KEY(CTRL+S)'),['key','ctrl+s']); eq(parse('\\{F4}'),['key','F4']);
    eq(parse('\\+{TAB}'),['key','shift+Tab']); eq(parse('\\^s'),['key','ctrl+s']);
    eq(parse('*AX'),['key','alt+x']); eq(parse('*F12'),['key','F12']);
    eq(parse('PROMPT(¿Sigo?)'),['prompt','¿Sigo?']); eq(parse('F4'),['text','F4']);
    eq(command('*SAVE',aliases('*SAVE=CTRL+S')),['key','ctrl+s']);
    eq(compile([['1'],['','TAB','a'],['b']],1,1,'').map(a=>a.pos),['B2','C2']);
    fails(()=>parse('*SAVE')); fails(()=>parse('*SL99999')); fails(()=>parse('*KEY(x;echo)'));
    fails(()=>parseGrid('"sin cierre')); fails(()=>parse('x\ny')); fails(()=>parseGrid('"x\ny"'));
    fails(()=>compile([['']],0,0,'')); fails(()=>aliases('*SL9=F4'));
    eq(parseGrid('a,"b;c",d\r\n1,"2;3",4'),[['a','b;c','d'],['1','2;3','4']]);
    eq(parseGrid('sep=;\n01;"$1,25";Bs As'),[['01','$1,25','Bs As']]);
    eq(parseGrid('sep=,\n"a;b",c'),[['a;b','c']]);
    eq(parse('\\%F%V'),['series',['alt+f','alt+v']]);
    eq(parse('\\%A%{DOWN 4}{ENTER}'),['series',['alt+a','alt+Down','alt+Down','alt+Down','alt+Down','Return']]);
    eq(parse('\\{TAB 2}~'),['series',['Tab','Tab','Return']]);
    eq(parse('\\^+{F3}'),['key','ctrl+shift+F3']);
    eq(parse('\\{BKSP}'),['key','BackSpace']);
    eq(parse('*ML(102, 301)'),['mouse',{button:'ML',x:102,y:301}]);
    eq(parse('*mr(0,0)')[1].button,'MR');
    eq(parse('*DL(110,400)')[1].button,'DL');
    fails(()=>parse('*ML(-1,0)'));fails(()=>parse('*ML(0)')); fails(()=>parse('*CW(other)'));
    fails(()=>parse('\\{DOWN 101}')); fails(()=>parse('\\^')); fails(()=>parse('\\{TAB 0}'));
    fails(()=>parse('\\{TAB 100}{TAB 100}{TAB 100}'));
    fails(()=>parse('\\{SPACE 5')); fails(()=>aliases('*ML=ctrl+b'));
    const cmdList=(r,options)=>compile([r],0,0,'',options).map(t=>[t.kind,t.value]);
    eq(cmdList(['TAB','','*DN'],{raw:true}),[['text','TAB'],['key','Tab'],['key','Tab'],['text','*DN']]);
    eq(cmdList(['C','D','ENT'],{autoTab:true}),[['text','C'],['key','Tab'],['text','D'],['key','Tab'],['key','Return']]);
    eq(cmdList(['*SAVE'],{raw:true}),[['text','*SAVE']]);
    eq(cmdList(['','','a',''],{raw:true}),[['key','Tab'],['key','Tab'],['text','a']]);
    eq(cmdList(['0001','TAB','','ENT'],{}),[['text','0001'],['key','Tab'],['key','Return']]);
    eq(cmdList(['\\{DOWN 3}'],{}).length,3);
    eq(recordKey('Tab',false,false,false),'TAB');
    eq(recordKey('ISO_Left_Tab',true,false,false),'*BT');
    eq(recordKey('s',false,true,false),'*KEY(CTRL+S)');
    eq(recordKey('v',false,true,false),null);
    eq(recordKey('F12',false,false,false),'*F12');
    eq(recordKey('Return',false,false,false),'ENT');
    eq(recordKey('Down',false,true,false),'*KEY(CTRL+DOWN)');
    eq(recordKey('A',true,false,false),null);
    const target={id:'202',focus:'202'},point=readPointer('X=15\nY=38\nSCREEN=0\nWINDOW=202');
    eq(point,{id:'202',x:15,y:38});
    eq(checkPointer(point,target,15,38),undefined);
    fails(()=>checkPointer(point,target,16,38)); fails(()=>checkPointer(point,{id:'99'},15,38));
    fails(()=>readPointer('SCREEN=0'));
    eq(checkFocus(target,'202','202'),undefined);
    fails(()=>checkFocus(target,'202','99'));fails(()=>checkFocus(target,'99','202'));
    fails(()=>checkFocus(null,'202','202'));
    const tree=parseWindowTree('81791576',[
        'xwininfo: Window id: 0x4e00a58 "Host"',
        '  Root window id: 0x1db (the root window)',
        '  Parent window id: 0x600cda "Frame"',
        '     1 child:',
        '     0x4c00007 "EmbeddedFrame": () 800x600+0+0',
        '        2 children:',
        '        0x4c00010 "FocusProxy": () 1x1+0+0',
        '        0x4c00016 "Panel": () 800x600+0+0'
    ].join('\n'));
    eq(tree.has('81791576')&&tree.has('79691783')&&tree.has('79691792')&&tree.has('79691798'),true);
    eq(tree.has('475')||tree.has('6294746'),false);
    const emb={id:'81791576',focus:'79691792',family:tree};
    eq(checkFocus(emb,'81791576','79691792'),undefined);
    eq(checkFocus({id:'81791576',focus:'81791576',family:tree},'81791576','79691792'),undefined);
    fails(()=>checkFocus(emb,'999','79691792'));
    fails(()=>checkFocus(emb,'81791576','999'));
    eq(checkPointer({id:'79691798',x:2500,y:1400},emb,2500,1400),undefined);
    fails(()=>checkPointer({id:'999',x:2500,y:1400},emb,2500,1400));
    fails(()=>compile([['x']],1,0,''));
    const tsv=[['01','A;B','Ñandú',''],['','0','a"b','-1']];
    eq(parseGrid(dump(tsv,'\t'),'\t'),tsv);
    eq(cmdList(["'*ML(100,200)"],{}),[['text','*ML(100,200)']]);
    return n;
}


function makeRunner(plan,p,io) {
    let i=0, offset=0, waiting=false, done=false, chars=null;
    function tick() {
        if(done) return;
        const a=plan[i];
        if(!a) {done=true;io.finish();return;}
        if(!waiting && (p.step || a.kind==='prompt')) {
            waiting=true;
            if (!io.ask(a)) {done=true;io.cancel(a);return;}
            io.next(5000,tick);
            return;
        }
        io.verify();
        io.report(a,i);
        let delay=p.lag;
        if (a.kind==='text') {
            if(!chars) chars=Array.from(a.value);
            io.text(chars[offset],p.speed);
            offset++;
            if(offset<chars.length) {io.next(1,tick);return;}
        } else if(a.kind==='key') io.key(a.value);
        else if(a.kind==='mouse') io.mouse(a.value);
        else if(a.kind==='wait') delay=a.value;
        else if(a.kind!=='prompt') throw new Error('Tipo de acción desconocido');
        offset=0; chars=null; i++; waiting=false;
        io.next(delay,tick);
    }
    return tick;
}


function testRunner() {
    const p={speed:20,lag:250,step:false};
    function simulate(input,stopAfter=-1,accept=true,params=p) {
        const log=[], queue=[];
        const io={
            next:(ms,f)=>queue.push(f),report:()=>{},ask:()=>accept,
            verify:()=>check(stopAfter<0||log.length<stopAfter,'foco'),
            text:s=>log.push(s),key:k=>log.push(k),mouse:m=>log.push(m.button),
            finish:()=>log.push('fin'),cancel:()=>log.push('cancelado')
        };
        queue.push(makeRunner(compile([input],0,0,''),params,io));
        try {while(queue.length) queue.shift()();} catch(e) {log.push(e.message);}
        return log.join('|');
    }
    check(simulate(['01','TAB','Ñ','*SL(2)','ENT'])==='0|1|Tab|Ñ|Return|fin','Orden de ejecución');
    check(simulate(['1234','ENT'],2)==='1|2|foco','Cambio de foco');
    check(simulate(['PROMPT(Continuar)','ENT'],-1,false)==='cancelado','Cancelar');
    check(simulate(['a','ENT'],-1,false,{step:true})==='cancelado','Paso a paso');
    check(simulate(['😃','*KEY(CTRL+S)'])==='😃|ctrl+s|fin','Unicode');
    check(simulate(['*ML(0,0)','TEST','*DL(2,4)'])==='ML|T|E|S|T|DL|fin','Clics');
    check(simulate(['*MR(1,1)'],0)==='foco','Bloqueo de clic sin foco');
    check(simulate(['\\%F%V','\\{DOWN 2}'])==='alt+f|alt+v|Down|Down|fin','Comandos compuestos');
    check(simulate(['007','TAB','a'],3)==='0|0|7|foco','Pérdida de foco antes del tabulador');
    check(simulate(['uno','PROMPT(¿Sigo?)','dos'],-1,false)==='u|n|o|cancelado','Cancelar en carga');
    return 10;
}


function main() {
    imports.gi.versions.Gtk='3.0';
    imports.gi.versions.Gdk='3.0';
    const {Gtk,Gdk,Gio,GLib,GObject}=imports.gi;
    const bytes=imports.byteArray;
    let x11=null;
    try {
        imports.gi.versions.GdkX11='3.0';
        x11=imports.gi.GdkX11;
    } catch(e) { /* La grilla puede usarse sin el backend X11. */ }
    if(!Gtk.init_check(null)[0]) throw new Error('No se pudo abrir la pantalla. Usá --inspect ARCHIVO.dld o --test para trabajar sin escritorio.');
    const clip=Gtk.Clipboard.get_default(Gdk.Display.get_default());
    GLib.set_application_name('OpenLoad');
    const win=new Gtk.Window({title:'OpenLoad · Planilla de macros',default_width:1130,default_height:690});
    const css=new Gtk.CssProvider();
    css.load_from_data(bytes.fromString(
        '#banner {background:#12374a;color:#ffffff;padding:12px 16px;} #brand{font-size:19px;font-weight:bold;}' +
        '#ribbon {background:#e9f1f5;color:#183847;padding:7px 12px;} #ribbon label{color:#183847;}' +
        '#sheet{background:#c9d8df;} #sheet label{color:#25455a;background:#e9f1f5;padding:4px;}' +
        '#sheet entry {border-radius:0;min-height:27px;font-size:14px;padding:2px 6px;color:#163a4a;background:#ffffff;border:1px solid transparent;box-shadow:none;}' +
        '#sheet entry.macro {color:#075e59;background:#e1f7f2;font-weight:bold;}' +
        '#sheet entry:focus{border:1px solid #047a89;box-shadow:inset 0 0 0 1px #047a89;background:#ecfaff;}' +
        '#sheet entry.picked,#sheet button.picked label{background:#b2dcff;color:#102f50;}' +
        '#foot {padding:9px 12px;background:#12374a;color:#ffffff;} #foot label,#banner label{color:white;}' +
        '#run {background:#00685e;color:white;border:1px solid #005b50;text-shadow:none;} #stop {color:#a62621;background:#fff1ec;text-shadow:none;}'));
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(),css,Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    function box(vertical=false,spacing=6,name='') {
        const b=new Gtk.Box({orientation:vertical?Gtk.Orientation.VERTICAL:Gtk.Orientation.HORIZONTAL,spacing});
        if (name) b.set_name(name); return b;
    }
    function add(b,w,expand=false) { b.pack_start(w,expand,true,0); return w; }
    function label(b,s,expand=false) {
        const l=new Gtk.Label({label:s,xalign:0});
        if (expand) l.set_ellipsize(3);
        return add(b,l,expand);
    }
    function show(msg) { status.set_text(msg); }
    function runSafe(fn) {
        try {return fn();} catch(e) {message(e.message,false); return false;}
    }
    function button(b,s,fn,name='') {
        const w=new Gtk.Button({label:s});
        if (name) w.set_name(name);
        w.connect('clicked',()=>{runSafe(fn);});
        return add(b,w);
    }
    function message(text,ask) {
        const dlg=new Gtk.MessageDialog({transient_for:win,modal:true,
            message_type:ask?Gtk.MessageType.QUESTION:Gtk.MessageType.INFO,
            buttons:ask?Gtk.ButtonsType.OK_CANCEL:Gtk.ButtonsType.CLOSE,text:String(text)});
        if (ask) dlg.set_default_response(Gtk.ResponseType.CANCEL);
        const result=dlg.run(); dlg.destroy(); return result===Gtk.ResponseType.OK;
    }
    function displayText(title,text) {
        const d=new Gtk.Dialog({title,transient_for:win,modal:true});
        d.set_default_size(710,485);
        d.add_button('Cerrar',Gtk.ResponseType.CLOSE);
        const sw=new Gtk.ScrolledWindow({margin:10});
        const view=new Gtk.TextView({editable:false,monospace:true,wrap_mode:Gtk.WrapMode.WORD_CHAR,
            top_margin:12,bottom_margin:12,left_margin:14,right_margin:14});
        view.get_buffer().set_text(text,-1); sw.add(view);
        add(d.get_content_area(),sw,true);
        d.show_all(); d.run(); d.destroy();
    }
    function spin(b,t,limit,initial,min=1) {
        label(b,t);
        const s=Gtk.SpinButton.new_with_range(min,limit,1);
        s.set_numeric(true); s.set_value(initial); return add(b,s);
    }
    const root=box(true,0); win.add(root);
    const banner=add(root,box(false,12,'banner'));
    label(banner,'OpenLoad').set_name('brand');
    const title=label(banner,'Planilla nueva',true);
    label(banner,'LINUX    /    0.5');
    const body=add(root,box(true,5),true);
    const bar=add(body,box(false,5)); bar.set_margin_start(12); bar.set_margin_end(12); bar.set_margin_top(5);
    const ribbon=add(body,box(false,7,'ribbon'));
    const from=spin(ribbon,'Desde',MAXROW,1), to=spin(ribbon,'Hasta',MAXROW,1);
    const lag=spin(ribbon,'Pausa (ms)',10000,300,20);
    const keyLag=spin(ribbon,'Carácter (ms)',150,30,8);
    const step=add(ribbon,new Gtk.CheckButton({label:'Paso a paso'}));
    const pos=label(ribbon,'A1',true); pos.set_xalign(1);
    const modes=add(body,box(false,7)); modes.set_margin_start(12); modes.set_margin_end(12);
    label(modes,'Modo');
    const mode=add(modes,new Gtk.ComboBoxText());
    ['Macros de grilla','Macros + TAB tras cada dato','Solo datos · TAB entre columnas'].forEach(s=>mode.append_text(s));
    mode.set_active(0);
    const allowMouse=add(modes,new Gtk.CheckButton({label:'Permitir clics'}));
    const viewport=add(body,new Gtk.ScrolledWindow({margin_start:12,margin_end:12,
        min_content_height:170,shadow_type:Gtk.ShadowType.IN}),true);
    const sheet=new Gtk.Grid({column_spacing:1,row_spacing:1}); sheet.set_name('sheet');
    viewport.add(sheet);
    const pages=add(body,box(false,6)); pages.set_margin_start(12); pages.set_margin_end(12);
    const cmds=add(body,box(false,6)); cmds.set_margin_start(12); cmds.set_margin_end(12);
    label(cmds,'Atajos');
    const defs=add(cmds,new Gtk.Entry({placeholder_text:'Ej. *GUARDAR=CTRL+S; *BUSCAR=F8'}),true);
    label(cmds,'TAB    ENT    *DN    *SL(1)    \\{F4}    *KEY(CTRL+S)');
    const controls=add(body,box(false,6,'ribbon'));
    const foot=add(root,box(false,8,'foot'));
    const status=label(foot,'Pegá desde Calc con Ctrl+V o abrí el ejemplo. La vista previa no envía teclas.',true);
    const stop=button(foot,'Detener',()=>abort('Operación cancelada.'),'stop');
    stop.set_sensitive(false);
    const H=24,W=12;
    let rows=[],r0=0,c0=0,selR=0,selC=0,rendering=false,dirty=false,fileTitle='Planilla nueva';
    let dld=null;
    let revision=0,pasting=false;
    let inputs=[],heads=[],rowLabels=[],undoState=null;
    function changed(yes=true) {
        revision++; dirty=yes; title.set_text((yes?'●  ':'')+fileTitle);
    }
    function pushUndo() {
        undoState={rows:rows.map(v=>v.slice()),defs:defs.get_text(),fileTitle,dirty,selR,selC,
            settings:settings(),start:from.get_value_as_int(),end:to.get_value_as_int()};
    }
    function undo() {
        check(undoState,'No hay una operación de bloque para deshacer.');
        const u=undoState; undoState=null; rows=u.rows; defs.set_text(u.defs);
        applySettings(u.settings);fileTitle=u.fileTitle; changed(u.dirty); from.set_value(u.start); to.set_value(u.end);
        focus(u.selR,u.selC,true); show('Se restauró el estado anterior a la operación de bloque.');
    }
    function at(r,c) {return (rows[r]||[])[c]||'';}
    function put(r,c,v) {
        while(rows.length<=r) rows.push([]);
        const a=rows[r]; while(a.length<=c) a.push('');
        a[c]=v; while(a.length&&!a[a.length-1]) a.pop();
    }
    function color(w,v) {
        const st=w.get_style_context();
        if (mode.get_active()!==2 && /^(?:\*|\\|TAB$|ENT$|ENTER$|RETURN$|PROMPT\()/i.test(v)) st.add_class('macro');
        else st.remove_class('macro');
    }
    function refresh() {
        rendering=true;
        for(let c=0;c<W;c++) heads[c].set_label(col(c0+c));
        for(let r=0;r<H;r++) {
            rowLabels[r].set_label(String(r0+r+1));
            for(let c=0;c<W;c++) {
                const w=inputs[r][c],v=at(r+r0,c+c0);
                w.set_text(v); color(w,v);
            }
        }
        rendering=false;
        paint();
        pageName.set_text('Filas '+(r0+1)+'–'+(r0+H)+'    ·    '+col(c0)+'–'+col(c0+W-1));
    }
    function focus(r,c,force=false,keep=false) {
        if(!keep) deselect();
        selR=Math.max(0,Math.min(MAXROW-1,r)); selC=Math.max(0,Math.min(MAXCOL-1,c));
        if(force||selR<r0||selR>=r0+H||selC<c0||selC>=c0+W) {
            r0=Math.min(MAXROW-H,Math.floor(selR/H)*H);
            c0=Math.min(MAXCOL-W,Math.floor(selC/W)*W); refresh();
        }
        const w=inputs[selR-r0][selC-c0];
        w.grab_focus(); w.select_region(0,-1); pos.set_text(cell(selR,selC));
    }
    function insertBlock(values,rr,cc) {
        check(job===null,'Hay una operación en curso.');
        check(rr+values.length<=MAXROW && values.every(v=>v.length+cc<=MAXCOL),'El bloque excede la grilla.');
        const rev=revision;
        if(values.some((row,r)=>row.some((v,c)=>at(rr+r,cc+c)))&&
           !message('La operación reemplaza celdas con datos a partir de '+cell(rr,cc)+'. ¿Continuar?',true))return;
        check(rev===revision && job===null,'La hoja cambió. Volvé a pegar.');
        pushUndo();
        values.forEach((row,r)=>row.forEach((v,c)=>put(rr+r,cc+c,v)));
        from.set_value(rr+1); to.set_value(rr+1);
        changed(); focus(rr,cc,true);
        show('Pegadas '+values.length+' filas. Quedó seleccionada la primera. Revisá “Hasta” para ampliar.');
    }
    function paste() {
        if (pasting||job!==null) return;
        const rr=selR,cc=selC,rev=revision;
        pasting=true;
        try {
            const raw=clip.wait_for_text();
            check(raw,'El portapapeles no contiene texto.');
            check(rev===revision && job===null,'La hoja cambió. Volvé a pegar.');
            insertBlock(parseGrid(raw,'\t'),rr,cc);
        } finally {pasting=false;}
    }
    function copyRows() {
        from.update(); to.update();
        const a=from.get_value_as_int()-1,b=to.get_value_as_int();
        check(a<b && a<rows.length,'Seleccioná filas con datos.');
        clip.set_text(dump(rows.slice(a,b),'\t'),-1);
        show('Rango copiado en formato TSV.');
    }
    function fill() {
        to.update();
        const end=to.get_value_as_int()-1;
        check(end>selR && at(selR,selC),'Elegí una celda con contenido y un valor “Hasta” mayor a su fila.');
        if (!message('¿Repetir '+cell(selR,selC)+' hasta '+cell(end,selC)+' y reemplazar lo que haya?',true)) return;
        pushUndo();
        for(let r=selR+1;r<=end;r++) put(r,selC,at(selR,selC));
        changed(); refresh();
    }
    function insertColumn() {
        check(rows.every(row=>row.length<MAXCOL),'No hay lugar para otra columna.');
        deselect(); pushUndo(); for(const row of rows) if (row.length>selC) row.splice(selC,0,'');
        changed(); refresh(); show('Columna insertada en '+col(selC)+'.');
    }
    let kind='', picked=new Set(), anchor=0, drag=null;
    function paint() {
        function mark(w,on) {
            const style=w.get_style_context();
            if(on) style.add_class('picked'); else style.remove_class('picked');
        }
        heads.forEach((w,c)=>mark(w,kind==='col'&&picked.has(c+c0)));
        inputs.forEach((line,r)=>{
            const row=kind==='row'&&picked.has(r+r0);
            mark(rowLabels[r],row);
            line.forEach((w,c)=>mark(w,row||(kind==='col'?picked.has(c+c0):
                kind==='cell'&&picked.has((r+r0)*MAXCOL+c+c0))));
        });
    }
    function deselect() {
        drag=null;
        if(kind) { kind=''; picked.clear(); paint(); }
    }
    function pick(type,id,mask) {
        const extend=kind===type&&(mask&Gdk.ModifierType.SHIFT_MASK);
        const toggle=kind===type&&(mask&Gdk.ModifierType.CONTROL_MASK);
        if(!toggle) picked.clear();
        kind=type;
        if(!extend) anchor=id;
        if(toggle&&!extend&&picked.has(id)) picked.delete(id);
        else if(type==='cell') {
            const a=Math.floor(anchor/MAXCOL), b=Math.floor(id/MAXCOL);
            for(let r=Math.min(a,b);r<=Math.max(a,b);r++)
                for(let c=Math.min(anchor%MAXCOL,id%MAXCOL);c<=Math.max(anchor%MAXCOL,id%MAXCOL);c++)
                    picked.add(r*MAXCOL+c);
        } else for(let j=Math.min(anchor,id);j<=Math.max(anchor,id);j++) picked.add(j);
        paint();
    }
    function erase(shift) {
        check(job===null&&picked.size,'Seleccioná celdas, filas o columnas.');
        const axis=kind==='row'?'filas':kind==='col'?'columnas':'celdas';
        const move=shift&&kind!=='cell';
        const detail=picked.size+' '+axis;
        if(!message(move?'¿Eliminar y desplazar los datos siguientes? Selección de '+detail:
            '¿Vaciar el contenido sin desplazar datos? Selección de '+detail,true)) return;
        pushUndo();
        if(move) rows=removeAxes(rows,kind==='row',picked);
        else if(kind==='cell') {
            for(const id of picked) {
                const r=Math.floor(id/MAXCOL), c=id%MAXCOL;
                if(at(r,c)) put(r,c,'');
            }
        } else rows.forEach((row,r)=>{
            if(kind==='row') { if(picked.has(r)) rows[r]=[]; }
            else for(const c of picked) if(c<row.length) row[c]='';
        });
        deselect(); changed(); refresh();
        if(move) { from.set_value(selR+1); to.set_value(selR+1); }
        show('Selección borrada. Podés usar Deshacer bloque.');
    }
    function headerMenu(widget,isRow,index) {
        const name=isRow?'fila':'columna';
        widget.set_tooltip_text('Clic derecho para editar la '+name);
        widget.connect('button-press-event',(_,event)=>{
            const type=isRow?'row':'col', button=event.get_button()[1];
            if(button!==1&&button!==3) return false;
            const i=index(), title=name+' '+(isRow?i+1:col(i));
            focus(isRow?i:selR,isRow?selC:i,false,true);
            if(button===1||kind!==type||!picked.has(i)) pick(type,i,button===1?event.get_state()[1]:0);
            if(isRow) { from.set_value(i+1); to.set_value(i+1); }
            if(button===1) return true;
            const menu=new Gtk.Menu();
            menu.attach_to_widget(widget,null);
            function action(label,fn,suffix=true) {
                const item=new Gtk.MenuItem({label:label+(suffix?' '+title:'')});
                item.connect('activate',()=>{runSafe(fn);});
                menu.append(item);
            }
            action('Copiar',()=>{
                const block=isRow?[rows[i]||[]]:rows.map(row=>[row[i]||'']);
                check(block.some(row=>row.some(Boolean)),'La '+title+' está vacía.');
                clip.set_text(dump(block,'\t'),-1);
                show('Se copió la '+title+'.');
            });
            action('Pegar desde el inicio de la',()=>{ focus(isRow?i:0,isRow?0:i); paste(); });
            action('Insertar antes de la',()=>{
                if(!isRow) return insertColumn();
                check(rows.length<MAXROW,'No hay lugar para otra fila.');
                pushUndo();
                while(rows.length<i) rows.push([]);
                rows.splice(i,0,[]);
                changed(); refresh(); selectRow(i);
            });
            action('Eliminar '+picked.size+(isRow?' fila(s)':' columna(s)'),()=>erase(true),false);
            menu.connect('selection-done',()=>menu.detach());
            menu.show_all(); menu.popup_at_pointer(event);
            return true;
        });
    }
    function selectRow(r) {
        from.set_value(r+1); to.set_value(r+1); focus(r,0);
        show('Fila '+(r+1)+' seleccionada para vista previa o envío.');
    }
    sheet.attach(new Gtk.Label({label:'#',width_chars:5}),0,0,1,1);
    for(let c=0;c<W;c++) {
        const h=new Gtk.Button({label:col(c),relief:Gtk.ReliefStyle.NONE});
        h.connect('clicked',()=>focus(0,c0+c));
        headerMenu(h,false,()=>c0+c);
        sheet.attach(h,c+1,0,1,1); heads.push(h);
    }
    for(let r=0;r<H;r++) {
        const rowButton=new Gtk.Button({label:String(r+1),relief:Gtk.ReliefStyle.NONE,tooltip_text:'Seleccionar solo esta fila'});
        headerMenu(rowButton,true,()=>r0+r);
        rowButton.connect('clicked',()=>selectRow(r0+r)); rowLabels.push(rowButton);
        sheet.attach(rowButton,0,r+1,1,1);
        const row=[];
        for(let c=0;c<W;c++) {
            const e=new Gtk.Entry({width_chars:13,max_length:MAXCELL,has_frame:false,hexpand:true});
            row.push(e); sheet.attach(e,c+1,r+1,1,1);
            e.add_events(Gdk.EventMask.BUTTON1_MOTION_MASK);
            e.connect('button-press-event',(_,ev)=>{
                if(ev.get_button()[1]!==1) return false;
                const id=(r+r0)*MAXCOL+c+c0, mask=ev.get_state()[1];
                selR=r+r0; selC=c+c0; e.grab_focus();
                pick('cell',id,mask);
                drag={e,id};
                return !!(mask&(Gdk.ModifierType.SHIFT_MASK|Gdk.ModifierType.CONTROL_MASK));
            });
            e.connect('button-release-event',()=>{drag=null; return false;});
            e.connect('motion-notify-event',(_,ev)=>{
                if(!drag||drag.e!==e||!(ev.get_state()[1]&Gdk.ModifierType.BUTTON1_MASK)) return false;
                const [,x,y]=ev.get_root_coords(), [,wx,wy]=win.get_window().get_origin();
                const [,sx,sy]=sheet.translate_coordinates(win,0,0);
                const rr=inputs.findIndex(line=>{const a=line[0].get_allocation(); return y-wy-sy>=a.y&&y-wy-sy<a.y+a.height;});
                const cc=inputs[0].findIndex(w=>{const a=w.get_allocation(); return x-wx-sx>=a.x&&x-wx-sx<a.x+a.width;});
                if(rr<0||cc<0) return false;
                const id=(rr+r0)*MAXCOL+cc+c0;
                if(id!==drag.id) { drag.id=id; pick('cell',id,Gdk.ModifierType.SHIFT_MASK); }
                return picked.size>1;
            });
            e.connect('focus-in-event',()=>{if(selR!==r+r0||selC!==c+c0) deselect(); selR=r+r0; selC=c+c0; pos.set_text(cell(selR,selC)); return false;});
            e.connect('changed',()=>{
                if (rendering) return;
                deselect();
                const s=e.get_text(); put(r0+r,c0+c,s); color(e,s); changed();
            });
            e.connect('paste-clipboard',()=>{
                GObject.signal_stop_emission_by_name(e,'paste-clipboard');
                selR=r+r0; selC=c+c0; runSafe(paste);
            });
            e.connect('key-press-event',(w,ev)=>{
                const k=ev.get_keyval()[1], mask=ev.get_state()[1];
                if(k===Gdk.KEY_Escape) { deselect(); return true; }
                if((k===Gdk.KEY_Delete||k===Gdk.KEY_KP_Delete)&&picked.size) {
                    runSafe(()=>erase(false)); return true;
                }
                if ((mask&Gdk.ModifierType.CONTROL_MASK) && (k===Gdk.KEY_v||k===Gdk.KEY_V)) {
                    runSafe(paste); return true;
                }
                if(k===Gdk.KEY_Tab||k===Gdk.KEY_ISO_Left_Tab) {
                    focus(r0+r,c0+c+((mask&Gdk.ModifierType.SHIFT_MASK)?-1:1)); return true;
                }
                if([Gdk.KEY_Down,Gdk.KEY_Up,Gdk.KEY_Return,Gdk.KEY_KP_Enter].includes(k)){
                    focus(r0+r+(k===Gdk.KEY_Up?-1:1),c0+c); return true;
                }
                return false;
            });
        }
        inputs.push(row);
    }
    const pageName=label(pages,'',true);
    button(pages,'↑ Filas',()=>focus(r0-1,selC));
    button(pages,'↓ Filas',()=>focus(r0+H,selC));
    button(pages,'← Columnas',()=>focus(selR,c0-1));
    button(pages,'→ Columnas',()=>focus(selR,c0+W));
    button(pages,'Ir a Desde',()=>focus(from.get_value_as_int()-1,selC));
    button(pages,'Usar esta fila',()=>selectRow(selR));
    button(pages,'Borrar selección',()=>erase(true));
    defs.connect('changed',()=>changed());
    mode.connect('changed',()=>{refresh();changed();});
    for(const s of [lag,keyLag]) s.connect('value-changed',()=>changed());
    step.connect('toggled',()=>changed());
    function settings() {
        lag.update(); keyLag.update();
        return {dld,mode:mode.get_active(),lag:lag.get_value_as_int(),speed:keyLag.get_value_as_int(),step:step.get_active()};
    }
    function applySettings(s={}) {
        dld=s.dld||null;
        if(dld)check(typeof dld.group==='string' && dld.bindings && typeof dld.bindings==='object','Tabla de comandos inválida.');
        mode.set_active([0,1,2].includes(s.mode)?s.mode:0);
        lag.set_value(Number.isInteger(s.lag)&&s.lag>=20&&s.lag<=10000?s.lag:300);
        keyLag.set_value(Number.isInteger(s.speed)&&s.speed>=8&&s.speed<=150?s.speed:30);
        step.set_active(s.step===true);allowMouse.set_active(false);
        target=null; destination.set_text('Sin destino seleccionado');
    }


    function reset(data,name,config='',unsaved=false,options={}) {
        if (dirty&&!message('Hay cambios sin guardar. ¿Reemplazar la planilla?',true)) return false;
        pushUndo(); applySettings(options); rows=data; defs.set_text(config); fileTitle=name;
        from.set_value(1); to.set_value(1); focus(0,0,true); changed(unsaved);
        show('Se cargaron '+rows.length+' filas. Revisá los comandos con Vista previa antes de enviar.'); return true;
    }
    function choose(save,suggested) {
        const dialog=new Gtk.FileChooserDialog({title:save?'Guardar una copia':'Abrir .dld, .ol.json, .csv o .tsv',
            transient_for:win,modal:true,action:save?Gtk.FileChooserAction.SAVE:Gtk.FileChooserAction.OPEN});
        dialog.add_button('Cancelar',Gtk.ResponseType.CANCEL);
        dialog.add_button(save?'Guardar':'Abrir',Gtk.ResponseType.ACCEPT);
        if(save) {dialog.set_current_name(suggested); dialog.set_do_overwrite_confirmation(true);}
        const path=dialog.run()===Gtk.ResponseType.ACCEPT ? dialog.get_filename() : null;
        dialog.destroy(); return path;
    }
    function open(sourcePath) {
        const path=sourcePath||choose(false); if(!path) return;
        if(/\.dld$/i.test(path)) {
            const doc=readDld(path), info=dldSummary(doc);
            if(reset(doc.rows,GLib.path_get_basename(path),'',false,{...doc.options,dld:doc.dld})) {
                const missing=Object.keys(info.unresolved);
                show('DLD · '+info.rows+' filas · '+info.group+(missing.length?' · Sin asignar: '+missing.join(', '):'')+' · Revisá el rango y la vista previa.');
                message(dldReport(info),false);
            }
            return;
        }
        const [ok,buf]=GLib.file_get_contents(path);
        check(ok && buf.length<24000000,'No se pudo leer el archivo o pesa más de 24 MB.');
        check(!(typeof buf==='string'?buf.includes('\0'):buf.includes(0)),'El archivo contiene datos binarios. Guardalo como texto UTF-8.');
        const data=bytes.toString(buf).replace(/^\uFEFF/,'');
        check(!data.includes('\uFFFD'),'Revisá la codificación. Se necesita texto UTF-8 sin caracteres de reemplazo.');
        if (/\.json$/i.test(path)) {
            const info=JSON.parse(data);
            check(info.format==='openload-1'&&typeof info.grid==='string'&&typeof info.aliases==='string','Formato de proyecto desconocido.');
            check(info.aliases.length<60000 && !/[\n\r\x00]/.test(info.aliases),'Los atajos se separan con punto y coma.');
            reset(parseGrid(info.grid,'\t'),GLib.path_get_basename(path),info.aliases,false,info.settings||{});
        } else {
            const sep=/\.(tsv|txt)$/i.test(path)?'\t':null;
            reset(parseGrid(data,sep),GLib.path_get_basename(path));
        }
    }
    function save(project) {
        const path=choose(true,project?'carga.ol.json':'carga.tsv'); if(!path) return;
        check(project?/\.json$/i.test(path):/\.tsv$/i.test(path),'Conservá la extensión '+(project?'.json':'.tsv')+'.');
        const grid=dump(rows,'\t');
        check(grid.length<12000000,'La planilla supera el límite. Dividila antes de guardar.');
        const data=project?JSON.stringify({format:'openload-1',grid,aliases:defs.get_text(),settings:settings()},null,2):grid;
        const buf=bytes.fromString(data);
        check(buf.length<24000000,'El archivo resultante supera 24 MB.');
        check(GLib.file_set_contents(path,buf),'No se pudo guardar.');
        if (project) {fileTitle=GLib.path_get_basename(path);changed(false);}
        show((project?'Guardado en ':'Exportado sin atajos a ')+path);
    }
    function example() {
        reset([['000123','TAB','Ushuaia','TAB','3'],['000124','TAB','Tolhuin','TAB','4']],'Ejemplo local');
    }
    function build(isPreview=false) {
        from.update(); to.update();
        const a=from.get_value_as_int(),b=to.get_value_as_int();
        check(a<=b,'La fila Hasta es menor a Desde.');
        const m=mode.get_active();
        if(dld&&!isPreview) {
            check(!dld.extraGrids,'No se admite el envío con una grilla adicional de cabecera o pie.');
            check(m!==2,'El modo Solo datos no es válido para el envío de una plantilla .dld con comandos.');
        }
        return compile(rows,a-1,b-1,m===2?'':defs.get_text(),{autoTab:m===1,raw:m===2,dld,preview:isPreview});
    }
    function preview() {
        const plan=build(true);
        const lines=plan.slice(0,1500).map(a=>a.pos.padEnd(9,' ')+describe(a));
        if (plan.length>1500) lines.push('… Vista limitada a los primeros 1.500 pasos. Reducí el rango para revisar el resto.');
        const blocked=plan.filter(a=>a.kind==='blocked');
        if(blocked.length)lines.unshift('Envío bloqueado · '+blocked.length+' pasos sin resolver. Primero: '+blocked[0].pos+' '+blocked[0].value+'\n');
        displayText('Vista previa · '+plan.length+' pasos · Sin envío',lines.join('\n'));
    }
    function help() {
        displayText('OpenLoad Linux 0.5  ·  Guía rápida',[
            'PLANTILLAS DE DATALOAD',
            'Abrir lee el bloque principal de datos sin usar la ventana original. Los comandos sin combinación se marcan como bloqueados.',
            'La tabla se interpreta solo en el grupo seleccionado. Los atajos manuales permiten definir comandos faltantes.',
            'No se aplican los colores, las cabeceras, el portapapeles ni las esperas condicionales del programa original.',
            'Guardar crea una copia .ol.json. Al exportar como TSV se pierden atajos y metadatos.',
            '',
            'AUTOPRUEBA',
            'En X11, pulsá Autoprueba. Se abre un formulario local nuevo. No toques el teclado ni cambies el foco hasta que termine.',
            'Se lee el resultado de los tres campos. Esta prueba no usa la grilla ni la ventana seleccionada.',
            '',
            'PRUEBA MANUAL',
            '1. Tocá Ejemplo y después Vista previa. La primera fila tiene cinco pasos.',
            '2. Abrí Formulario de prueba. Volvé a la grilla y pulsá Elegir ventana.',
            '3. Dentro de 5 segundos hacé clic en el primer campo del formulario y soltá las teclas.',
            '4. Volvé a OpenLoad. Verificá el destino, pulsá Enviar y revisá la confirmación.',
            '5. Volvé al primer campo en los 5 segundos siguientes. Debe quedar 000123, Ushuaia y 3.',
            '   Este formulario no guarda ni transmite nada. Para repetir, vacialo primero.',
            '',
            'ARMAR UNA CARGA',
            'Arrastrá sobre celdas o usá Shift+clic para un rango y Ctrl+clic para elementos separados.',
            'Supr vacía sin mover. Borrar selección elimina filas o columnas completas. Esc cancela la selección.',
            'Clic derecho en un número de fila o letra de columna para copiar, pegar, insertar o eliminar.',
            'Ctrl+V pega bloques de Calc desde la celda activa. Para mover columnas insertá una columna vacía antes de la actual.',
            'Hasta indica la última fila inclusiva. Para copiar TAB a varias filas, elegí su celda inicial, ajustá Hasta y pulsá Rellenar.',
            'Deshacer bloque restaura la última operación de bloque y descarta cambios manuales posteriores.',
            'Los botones numerados seleccionan una fila. Navegá con Tab y Enter. Las columnas se recorren de izquierda a derecha.',
            'Macros de grilla omite vacíos. Macros + TAB agrega Tab tras cada dato, incluido el último. No agregues TAB extra.',
            'Solo datos conserva los comandos como texto, tabula entre columnas y respeta los vacíos internos.',
            'No se agrega Enter al terminar la fila. Si necesitás Enter usá ENT en modo Macros de grilla.',
            'Grabar registra texto y teclas únicamente dentro del recuadro local. Al terminar, revisá las celdas antes del envío.',
            '',
            'COMANDOS RECONOCIDOS',
            'TAB   ENT   *UP   *DN   *LEFT   *RIGHT   *HOME   *END   *PGUP   *PGDN',
            '*BS   *DEL   *INS   *ESC   *BT (Shift+Tab)   *SPACE   *F1 a *F24   *AX (Alt+X)',
            '\\{F4}   \\^s   \\+{TAB}   *KEY(CTRL+S)    *SL(0.5), *SL 3 o *SL2 (segundos)',
            'Secuencias en una celda: \\%F%V o \\%A%{DOWN 4}{ENTER}. % = Alt, ^ = Ctrl, + = Shift, ~ = Enter.',
            'PROMPT(¿Continuar?) pide confirmación y vuelve a dar 5 segundos para enfocar el destino.',
            'Atajos: *GUARDAR=CTRL+S; *OTRO=F7. No se presupone ninguna tecla para *SAVE.',
            'Para enviar TAB como dato escribí un apóstrofo antes: \'TAB. Un apóstrofo inicial se elimina.',
            'Se reconocen comandos también al pegar o importar. Revisá siempre el contenido y los atajos.',
            '',
            'MOUSE',
            'En X11, elegí el destino y una celda. Tomar posición registra las coordenadas de pantalla después de 5 segundos.',
            '*ML(400,300) clic izquierdo, *MR(400,300) derecho y *DL(400,300) doble izquierdo.',
            'Verificá la posición del control. Si se mueve la ventana o el contenido, las coordenadas pueden dejar de servir.',
            'Para cada envío habilitá Permitir clics. El programa comprueba la ventana bajo el cursor, no el control de destino.',
            '',
            'ARCHIVOS Y LÍMITES',
            'Guardar crea un proyecto .ol.json con las celdas y atajos. TSV guarda solo celdas. Ambos son texto sin cifrar.',
            'CSV UTF-8: coma o punto y coma. TSV UTF-8: tabuladores. No incluyas saltos de línea internos.',
            'Importa .dld de texto con grilla principal y atajos. No exporta .dld. Sin Excel nativo, grabación externa, cambio automático de ventana ni reproducción de Forms.',
            'X11: envía al foco del teclado. Detener corta los próximos pasos, no revierte lo ya enviado.',
            'No detecta cambios de campo o pestaña dentro de la misma ventana. Evitá usar el teclado mientras envía.',
            'Usá una ventana de prueba sin información real. No uses macros que no hayas revisado.'
        ].join('\n'));
    }
    function record() {
        check(mode.get_active()===0,'Para grabar, elegí el modo Macros de grilla.');
        const rr=selR,cc=selC,items=[];
        const d=new Gtk.Dialog({title:'Grabar una fila en '+cell(rr,cc),transient_for:win,modal:true});
        d.set_default_size(660,260);
        const content=box(true,10);add(d.get_content_area(),content,true);content.set_border_width(14);
        label(content,'Escribí solo en este campo. Tab, Enter, flechas y F1–F12 se agregan como comandos.');
        label(content,'No se graba nada de otras ventanas. Sin contraseñas ni datos sensibles.');
        const field=add(content,new Gtk.Entry({placeholder_text:'Ejemplo: 000123 → Tab → Ushuaia → Tab → 3',max_length:MAXCELL}));
        const row=add(content,box(false,5));
        const steps=label(content,'',true);
        const statusLine=label(content,'');
        function update() {
            steps.set_text(items.length?items.join('   |   '):'Todavía no hay celdas.');
            steps.set_ellipsize(2);
            statusLine.set_text(items.length+' celdas preparadas. Hay lugar para '+(MAXCOL-cc)+' en esta fila.');
        }
        function append(k) {
            const s=field.get_text();
            const needed=(s?1:0)+(k?1:0);
            if(items.length+needed>MAXCOL-cc || /[\x00-\x1f\x7f]/.test(s) || s.length>=MAXCELL) {
                statusLine.set_text('El texto tiene caracteres de control, es muy largo o faltan columnas.');
                return false;
            }
            if(s) {
                const needsQuote=/^(?:'|\*|\\|TAB$|ENT$|ENTER$|RETURN$|PROMPT\()/i.test(s);
                items.push((needsQuote?"'":'')+s);
            }
            if(k)items.push(k);
            field.set_text(''); update(); field.grab_focus(); return true;
        }
        for(const k of ['TAB','ENT','*DN','*UP','*SL(1)']) button(row,k,()=>append(k));
        button(row,'Quitar último',()=>{items.pop();update();field.grab_focus();});
        field.connect('key-press-event',(w,ev)=>{
            const key=Gdk.keyval_name(ev.get_keyval()[1]),mask=ev.get_state()[1];
            const k=recordKey(key,!!(mask&Gdk.ModifierType.SHIFT_MASK),!!(mask&Gdk.ModifierType.CONTROL_MASK),!!(mask&Gdk.ModifierType.MOD1_MASK));
            if(!k)return false;
            append(k); return true;
        });
        d.add_button('Cancelar',Gtk.ResponseType.CANCEL);d.add_button('Insertar en la grilla',Gtk.ResponseType.OK);
        update();d.show_all(); field.grab_focus();
        let ready=false;
        while(d.run()===Gtk.ResponseType.OK) {
            if(append('')) {ready=true;break;}
        }
        d.destroy();
        if(ready&&items.length)insertBlock([items],rr,cc);
    }
    button(modes,'Grabar',record);
    button(bar,'Nueva',()=>reset([],'Planilla nueva'));
    button(bar,'Abrir CSV / archivo',()=>open()); button(bar,'Guardar',()=>save(true)); button(bar,'TSV',()=>save(false));
    button(modes,'Copiar filas',copyRows);
    button(bar,'Pegar',paste); button(bar,'+ Columna',insertColumn); button(bar,'Rellenar',fill);
    button(bar,'Deshacer bloque',()=>{if(undoState&&message('¿Volver al estado previo al último bloque, incluidos los cambios manuales posteriores?',true))undo();});
    button(bar,'Ejemplo',example); button(bar,'Ayuda',help);
    let demo=null,demoFields=null;
    function demoForm() {
        if (demo) {demo.present();return;}
        demo=new Gtk.Window({title:'OpenLoad · Formulario de prueba',default_width:410,border_width:22});
        const container=box(true,8); demo.add(container);
        label(container,'PRUEBA LOCAL   /   Sin conexión ni guardado');
        const fields=['Código','Localidad','Cantidad'].map(s=>{
            label(container,s); return add(container,new Gtk.Entry());
        });
        button(container,'Vaciar y volver al primer campo',()=>{
            fields.forEach(w=>w.set_text('')); fields[0].grab_focus();
        });
        demoFields=fields;
        demo.connect('destroy',()=>{demo=null;demoFields=null;if(job==='prueba')abort('Se cerró la prueba.');});
        demo.show_all(); fields[0].grab_focus();
    }


    let job=null,target=null,last='',timer=0;
    const xdPath=GLib.find_program_in_path('xdotool');
    const xwinPath=GLib.find_program_in_path('xwininfo');
    function xd(args,input=null) {
        check(xdPath,'Falta xdotool. En Ubuntu: sudo apt install xdotool');
        const flags=Gio.SubprocessFlags;
        const p=Gio.Subprocess.new([xdPath].concat(args),flags.STDOUT_PIPE|flags.STDERR_PIPE|(input===null?0:flags.STDIN_PIPE));
        const [ok,out,err]=p.communicate_utf8(input,null);
        check(ok && p.get_successful() && !(err||'').trim(),'Falló xdotool ('+args[0]+'). Verificá la ventana y el teclado. '+(err||'').trim().slice(0,140));
        return (out||'').trim();
    }
    function windowFamily(id) {
        if(!xwinPath) return new Set([String(id)]);
        try {
            const flags=Gio.SubprocessFlags;
            const p=Gio.Subprocess.new([xwinPath,'-tree','-id',String(id)],flags.STDOUT_PIPE|flags.STDERR_PIPE);
            const [ok,out]=p.communicate_utf8(null,null);
            if(ok && p.get_successful()) return parseWindowTree(id,out);
        } catch(e) {}
        return new Set([String(id)]);
    }
    function active() {
        check(GLib.getenv('DISPLAY') && GLib.getenv('XDG_SESSION_TYPE')!=='wayland' &&
            (!GLib.getenv('WAYLAND_DISPLAY')||GLib.getenv('XDG_SESSION_TYPE')==='x11'),
            'El envío necesita una sesión X11. En Wayland usá solo la grilla y la vista previa.');
        const id=xd(['getactivewindow']);
        check(/^[1-9]\d*$/.test(id),'No se encontró una ventana activa en X11.'); return id;
    }
    function focused() {
        const f=xd(['getwindowfocus']);
        check(/^[1-9]\d*$/.test(f),'Falta el foco del teclado en X11.');
        return f;
    }
    function current(id) {
        const focus=focused();
        const family=windowFamily(id);
        check(focus===id || family.has(focus),'El foco del teclado no coincide con la ventana activa.');
        const name=xd(['getwindowname',id]);
        check(name.length>0 && active()===id,'El destino cambió o no tiene título.');
        return {id,name,focus,family};
    }
    function pointer() {return readPointer(xd(['getmouselocation','--shell']));}
    function verifyPointer(point,x,y) {
        if(target && !belongsToWindow(point.id,target)) target.family=windowFamily(target.id);
        checkPointer(point,target,x,y);
    }
    function capturePosition() {
        const rr=selR,cc=selC;
        check(target,'Elegí primero una ventana y la celda donde va el clic.');
        check(mode.get_active()!==2,'Cambiá el modo a Macros de grilla.');
        begin('posición');
        countdown(5,'Activá el destino y ubicá el puntero donde querés hacer clic',()=>{
            verify(); const point=pointer();
            verifyPointer(point,point.x,point.y);
            end('Posición capturada. No se hizo clic.'); win.present();
            insertBlock([['*ML('+point.x+','+point.y+')']],rr,cc);
        });
    }
    function clickAt(a) {
        check(allowMouse.get_active(),'Los clics no fueron habilitados.');
        verify();
        xd(['mousemove',String(a.x),String(a.y)]);
        for(let i=0;i<(a.button==='DL'?2:1);i++) {
            verify();
            verifyPointer(pointer(),a.x,a.y);
            xd(['click',a.button==='MR'?'3':'1']);
        }
    }
    function begin(kind) {
        check(job===null,'Hay una tarea en curso.');
        job=kind; last=''; body.set_sensitive(false); stop.set_sensitive(true);
    }
    function end(note) {
        if(timer) {GLib.source_remove(timer); timer=0;}
        allowMouse.set_active(false);
        if(job==='captura'&&!target) destination.set_text('Sin destino seleccionado');
        job=null; body.set_sensitive(true); stop.set_sensitive(false); show(note);
    }
    function abort(reason) {
        const isTest=job==='prueba';
        end(reason+(last?' · Último paso iniciado: '+last+'. Revisá el destino antes de volver a enviar.':''));
        if(isTest){win.present();show('Autoprueba interrumpida · '+reason);}
    }
    function schedule(ms,fn) {
        timer=GLib.timeout_add(GLib.PRIORITY_DEFAULT,Math.max(1,ms),()=>{
            timer=0;
            if(job!==null) {
                try {fn();} catch(e) {abort(e.message);}
            }
            return GLib.SOURCE_REMOVE;
        });
    }
    function countdown(n,caption,fn) {
        if(n===0) {fn(); return;}
        show(caption+' · '+n+' s');
        schedule(1000,()=>countdown(n-1,caption,fn));
    }
    function chooseTarget() {
        const self=active();
        target=null; allowMouse.set_active(false); destination.set_text('Elegí otra ventana…');
        begin('captura');
        countdown(5,'Hacé clic en el campo de destino',()=>{
            const id=active();
            check(id!==self,'No se eligió una ventana distinta de la planilla.');
            target=current(id); destination.set_text(target.name+'  ·  #'+id);
            end('Ventana seleccionada. Revisá la vista previa. Aún no se enviaron teclas.');
            win.present();
        });
    }
    function verify() {
        const a=active(), f=focused();
        if(target && a===target.id && f!==target.focus && !belongsToWindow(f,target)) {
            target.family=windowFamily(target.id);
        }
        checkFocus(target,a,f);
    }
    function send() {
        const plan=build();
        check(target,'Primero usá Elegir ventana. Podés abrir el formulario de prueba.');
        const clicks=plan.filter(a=>a.kind==='mouse').length;
        check(!clicks || allowMouse.get_active(),'La planilla contiene clics. Revisá las coordenadas y activá Permitir clics para esta ventana.');
        const id=target.id, name=target.name;
        check(xd(['getwindowname',id])===name,'Cambió el título del destino. Volvé a elegir la ventana.');
        const start=from.get_value_as_int(),finish=to.get_value_as_int();
        const rowsCount=new Set(plan.map(a=>a.row)).size;
        const text=(clicks?'Atención: '+clicks+' comandos de mouse por coordenadas absolutas.\n':'')+
            'Enviar a «'+name+'» (#'+id+')\n\nFilas '+start+' a '+finish+'  ·  '+rowsCount+
            ' con datos  ·  '+plan.length+' pasos\n'+
            plan.slice(0,8).map(a=>a.pos+'   '+describe(a).slice(0,75)).join('\n')+
            (plan.length>8?'\n… Revisá Vista previa para ver más.':'')+
            '\n\nSe enviarán pulsaciones reales. No se pueden deshacer desde acá. '+
            'Al aceptar, tenés 5 segundos para ubicar el cursor en el primer campo. '+
            'Volvé a la planilla para frenar. No se comprueba qué campo recibe las teclas.';
        if(!message(text,true)) return;
        const params=settings();
        const io={
            next:schedule,verify,mouse:clickAt,
            text:(s,delay)=>xd(['type','--delay',String(delay),'--file','-'],s),
            key:k=>xd(['key','--delay','25',k]),
            report:(a,i)=>{
                last=a.pos; show('Paso '+(i+1)+' de '+plan.length+'   ·   '+last+'   ·   Volvé a esta ventana para detener.');
            },
            ask:a=>{
                win.present();
                return message(a.pos+'  ·  '+describe(a).slice(0,200)+'\n\n¿Continuar? Volvé a enfocar el campo en 5 segundos.',true);
            },
            cancel:a=>abort('Cancelado antes de '+a.pos+'.'),
            finish:()=>end('Envío terminado · '+plan.length+' pasos. Verificá el resultado en el destino.')
        };
        const tick=makeRunner(plan,params,io);
        begin('envío');
        countdown(5,'Hacé clic en el primer campo del destino',()=>{
            verify();
            check(xd(['getwindowname',id])===name,'Cambió el destino. Elegí de nuevo la ventana.');
            tick();
        });
    }
    function selfTest() {
        active();
        if(!message('Se abrirá un formulario de prueba local. La aplicación escribirá 000123, Ushuaia y 3 con dos Tab. Mantené el foco en el formulario hasta el resultado. Solo se usarán datos ficticios. ¿Probar?',true)) return;
        const sample=['000123','Ushuaia','3'];
        if(demo) demo.destroy();
        target=null; destination.set_text('Sin destino seleccionado');
        demoForm(); demo.present(); demoFields[0].grab_focus();
        begin('prueba');
        countdown(2,'Probando el formulario local · no cambies de ventana',()=>{
            check(demo && demoFields && (typeof demo.is_active==='function'?demo.is_active():demo.is_active),'El formulario de prueba no está activo.');
            const dw=demo.get_window();
            check(x11 && dw && typeof dw.get_xid==='function','No se pudo comprobar el identificador X11 del formulario.');
            const id=String(dw.get_xid());
            check(active()===id,'La ventana de prueba perdió el foco.');
            const local=current(id);
            let expected=0;
            const io={
                next:schedule,
                verify:()=>{
                    check(demo && (typeof demo.is_active==='function'?demo.is_active():demo.is_active) && demo.get_focus()===demoFields[expected],
                        'El campo con foco no coincide con la prueba. Se detuvo el envío.');
                    checkFocus(local,active(),focused());
                },
                report:a=>{last=a.pos;show('Autoprueba local · '+last);},
                text:(s,delay)=>xd(['type','--delay',String(delay),'--file','-'],s),
                key:k=>{
                    check(k==='Tab' && expected<2,'Secuencia de prueba inválida.');
                    xd(['key','--delay','25','Tab']);expected++;
                },
                finish:()=>{
                    check(demoFields && demoFields.every((w,i)=>w.get_text()===sample[i]),
                        'El texto leído no coincide con la muestra. No uses el envío hasta revisar el teclado.');
                    end('Prueba correcta. El formulario recibió los tres valores y ambos tabuladores.');
                    win.present(); message('Prueba local correcta. Se verificaron 000123, Ushuaia y 3 en sus tres campos.',false);
                }
            };
            makeRunner(compile([sample],0,0,'',{raw:true}),{lag:220,speed:35,step:false},io)();
        });
    }
    button(modes,'Tomar posición',capturePosition);
    button(controls,'Formulario de prueba',demoForm);
    button(controls,'Autoprueba',selfTest);
    button(controls,'Elegir ventana',chooseTarget);
    const destination=label(controls,'Sin destino seleccionado',true);
    button(controls,'Vista previa',preview);
    button(controls,'Enviar…',send,'run');
    win.connect('key-press-event',(w,ev)=>{
        if (ev.get_keyval()[1]===Gdk.KEY_Escape && job!==null) {
            abort('Cancelado desde la planilla.'); return true;
        }
        return false;
    });
    win.connect('delete-event',()=>{
        if(job!==null) abort('Se detuvo la operación.');
        return dirty&&!message('¿Cerrar sin guardar los cambios?',true);
    });
    win.connect('destroy',()=>Gtk.main_quit());
    refresh(); win.show_all(); focus(0,0);
    if(ARGV.length===1) runSafe(()=>open(ARGV[0]));
    Gtk.main();
}
if (ARGV[0]==='--inspect') {
    check(ARGV.length===2,'Uso: gjs OpenLoad.js --inspect archivo.dld');
    print(JSON.stringify(dldSummary(readDld(ARGV[1])),null,2));
} else if (ARGV.includes('--test')) {
    print('OpenLoad · '+(testCore()+testRunner()+testDld())+' pruebas correctas del intérprete y el motor simulado.');
} else main();
