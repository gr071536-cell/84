// termon-84/js/os/basic.js
import { RetroAudio } from '../audio.js';
import { getDosDate, getDirAtPath, resolvePath, saveAllStorage } from '../fs.js';

function evalBasicExpr(expr, vars) {
  const parts = expr.trim().split('"');
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].toUpperCase().replace(/\b[A-Z][A-Z0-9]*\b/g, (token) => {
      if (token === 'INT') return 'Math.floor';
      if (token === 'ABS') return 'Math.abs';
      if (token === 'SQR') return 'Math.sqrt';
      if (token === 'SIN') return 'Math.sin';
      if (token === 'COS') return 'Math.cos';
      if (token === 'RND') return 'Math.random()';
      return Object.prototype.hasOwnProperty.call(vars, token) ? String(vars[token]) : '0';
    });
  }
  try {
    return Function(`"use strict"; return (${parts.join('"')});`)();
  } catch {
    return 0;
  }
}

export async function runBasicProgram(state, ctx) {
  const lineNums = Object.keys(state.basicProgram).map(Number).sort((a, b) => a - b);
  if (!lineNums.length) {
    ctx.printLine('Nenhum programa na memoria.');
    return;
  }

  ctx.setBusy(true);
  const vars = {};
  const forStack = [];
  let pc = 0;
  let steps = 0;

  while (pc < lineNums.length && state.isOn) {
    if (++steps > 2000) {
      ctx.printLine('?BREAK: LIMITE DE LOOP');
      break;
    }

    const ln = lineNums[pc];
    const stmt = state.basicProgram[ln].trim();
    const upper = stmt.toUpperCase();

    if (upper === 'END' || upper === 'STOP') {
      break;
    } else if (upper === 'CLS') {
      ctx.dom.outputLog.innerHTML = '';
    } else if (upper === 'BEEP') {
      RetroAudio.playBeep(880, 0.14, 0.08);
      await ctx.sleep(150);
    } else if (upper.startsWith('SOUND ')) {
      const args = stmt.slice(6).split(',');
      const freq = Number(evalBasicExpr(args[0] || '440', vars)) || 440;
      const dur = Math.min(2000, Math.max(20, Number(evalBasicExpr(args[1] || '100', vars)) || 100));
      RetroAudio.playBeep(freq, dur / 1000, 0.08);
      await ctx.sleep(dur + 20);
          } else if (upper.startsWith('PLAY ')) {
      const seq = stmt.slice(5).replace(/^"|"$/g, '').trim();
      ctx.printLine(`♪ ${seq}`);
      await RetroAudio.playSequence(seq);

    } else if (upper.startsWith('PRINT')) {
      const body = stmt.slice(5).trim();
      if (!body) {
        ctx.printLine('');
      } else {
        let out = '';
        for (const seg of body.split(';')) {
          const s = seg.trim();
          if (!s) continue;
          out += (s.startsWith('"') && s.endsWith('"'))
            ? s.slice(1, -1)
            : String(evalBasicExpr(s, vars));
        }
        ctx.printLine(out);
      }
    } else if (upper.startsWith('GOTO ')) {
      const target = Number(stmt.slice(5).trim());
      const idx = lineNums.indexOf(target);
      if (idx === -1) {
        ctx.printLine(`?UNDEF'D STATEMENT IN ${ln}`);
        break;
      }
      pc = idx;
      continue;
    } else if (upper.startsWith('FOR ')) {
      const m = stmt.match(/^FOR\s+([A-Z])\s*=\s*(.+?)\s+TO\s+(.+)$/i);
      if (m) {
        const vName = m[1].toUpperCase();
        vars[vName] = Number(evalBasicExpr(m[2], vars));
        forStack.push({ vName, limit: Number(evalBasicExpr(m[3], vars)), returnPc: pc });
      }
    } else if (upper.startsWith('NEXT')) {
      const top = forStack[forStack.length - 1];
      if (top) {
        vars[top.vName] = (vars[top.vName] || 0) + 1;
        if (vars[top.vName] <= top.limit) {
          pc = top.returnPc + 1;
          continue;
        }
        forStack.pop();
      }
    } else if (upper.startsWith('IF ')) {
      const m = stmt.match(/^IF\s+(.+?)\s+THEN\s+(\d+)$/i);
      if (m && evalBasicExpr(m[1].replace(/=(?!=)/g, '=='), vars)) {
        const idx = lineNums.indexOf(Number(m[2]));
        if (idx !== -1) {
          pc = idx;
          continue;
        }
      }
    } else if (upper.startsWith('LET ') || /^[A-Z][A-Z0-9]*\s*=/.test(upper)) {
      const cleanAssign = upper.startsWith('LET ') ? stmt.slice(4) : stmt;
      const eqIdx = cleanAssign.indexOf('=');
      vars[cleanAssign.slice(0, eqIdx).trim().toUpperCase()] = evalBasicExpr(cleanAssign.slice(eqIdx + 1), vars);
    }

    pc++;
    if (steps % 15 === 0) await ctx.sleep(10);
  }

  ctx.setBusy(false);
}

export function handleBasicInput(trimmed, state, ctx) {
  if (!trimmed) return;

  const numbered = trimmed.match(/^(\d+)\s*(.*)$/);
  if (numbered) {
    const ln = parseInt(numbered[1], 10);
    if (!numbered[2]) delete state.basicProgram[ln];
    else state.basicProgram[ln] = numbered[2];
    return;
  }

  const cmd = trimmed.split(/\s+/)[0].toUpperCase();
  const argStr = trimmed.slice(cmd.length).trim();

  if (cmd === 'HELP') {
    ctx.printLine('BASIC: <num> <cmd> | LIST | RUN | NEW | SAVE "ARQ.BAS" | LOAD "ARQ.BAS" | FILES | SYSTEM');
  } else if (cmd === 'LIST') {
    Object.keys(state.basicProgram).map(Number).sort((a, b) => a - b)
      .forEach(n => ctx.printLine(`${n} ${state.basicProgram[n]}`));
  } else if (cmd === 'NEW') {
    state.basicProgram = {};
    ctx.printLine('Memoria limpa.');
  } else if (cmd === 'RUN') {
    runBasicProgram(state, ctx);

  } else if (cmd === 'FILES') {
    const dir = getDirAtPath(state.currentDrive, state.currentPath, state, ctx);
    if (dir) ctx.printLine(Object.keys(dir.children).join('   '));
  } else if (cmd === 'SAVE') {
    const res = resolvePath(argStr.replace(/["']/g, '') || 'PROG.BAS', state, ctx);
    if (res.driveError || !res.parent) { ctx.printLine('?DEVICE IO ERROR'); return; }
    res.parent.children[res.name] = {
      type: 'file',
      date: getDosDate(),
      readonly: false,
      hidden: false,
      content: Object.keys(state.basicProgram).map(Number).sort((a, b) => a - b)
        .map(n => `${n} ${state.basicProgram[n]}`).join('\n')
    };
    saveAllStorage(state);
    RetroAudio.playFloppyRead(3);
    ctx.printLine(`Salvo em ${res.drive}:\\${res.fullPath.join('\\')}`);
  } else if (cmd === 'LOAD') {
    const res = resolvePath(argStr.replace(/["']/g, ''), state, ctx);
    if (res.driveError || !res.node || res.node.type !== 'file') { ctx.printLine('?FILE NOT FOUND'); return; }
    state.basicProgram = {};
    res.node.content.split('\n').forEach(l => {
      const m = l.trim().match(/^(\d+)\s+(.+)$/);
      if (m) state.basicProgram[parseInt(m[1], 10)] = m[2];
    });
    RetroAudio.playFloppyRead(3);
    ctx.printLine(`Carregado: ${res.name}`);
  } else if (cmd === 'SYSTEM' || cmd === 'EXIT') {
    state.mode = 'SHELL';
    if (state.osType === 'ROM_BASIC') state.osType = 'DOS';
  } else if (cmd === 'PRINT') {
    ctx.printLine(argStr.replace(/^"|"$/g, ''));
  } else if (cmd === 'BEEP') {
    RetroAudio.playBeep(880, 0.14, 0.08);
  } else {
    ctx.printLine('?SYNTAX ERROR');
  }
}
