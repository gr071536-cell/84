// termon-84/js/systems.js
export const EXTRA_SYSTEMS = {
  '8081984': {
    id: 'SAT-84',
    name: 'SATELITE BRASILSAT-01 // TELEMETRIA',
    baud: 1200,
    prompt: 'SAT-84>',
    users: {
      TELEMETRIA: { pass: 'ORBITA1', role: 'op' },
      ROOT: { pass: 'SOLAR84', role: 'root' }
    },
    banner: [
      '**********************************************',
      '  SAT-84 // ENLACE ASCENDENTE (1200 BAUD)',
      '  COMANDOS: LIST | READ <id> | DOWNLOAD <id> | TELEM | EXIT',
      '**********************************************'
    ],
    files: {
      '1': {
        title: 'TRANSPONDER.LOG',
        minRole: 'op',
        content: 'AZIMUTE 142.8 | SINAL -68dBm\nNota: ferroviaria 612-0090 usa senha RAIL+04.'
      },
      '2': {
        title: 'PULSO_SAT.TXT',
        minRole: 'root',
        content: 'C4:110 D4:110 F4:110 A4:180 G4:220 R:90 C5:300'
      },
      '3': {
        title: 'RT84.IMG',
        minRole: 'op',
        content: '{"format":"TERMON84_OS_IMG_V1","osId":"RT84","imageFile":"RT84.IMG","bootAddr":"B000","version":"1.4","checksum":"7E10","sizeBytes":18432,"label":"RT-84 Telemetria"}'
      }
    },
    extraCmds: {
      TELEM: 'TRANSPONDER OK | BATERIA 84% | QUEDA DE PACOTE: 0.02%'
    }
  },
  '6120090': {
    id: 'RAIL-NET',
    name: 'FERROVIA-SUL // CONTROLE DE PATIO',
    baud: 300,
    prompt: 'RAIL>',
    users: {
      DESPACHO: { pass: 'RAIL04', role: 'root' }
    },
    banner: [
      '==============================================',
      '  RAIL-NET // SINALIZACAO E BLOCOS',
      '=============================================='
    ],
    files: {
      '1': {
        title: 'BOOT_RAIL.IMG',
        minRole: 'root',
        content: '{"format":"TERMON84_DISK_V1","drive":"B","tree":{"type":"dir","date":"14/10/84","children":{"ROTA.TXT":{"type":"file","date":"14/10/84","readonly":false,"hidden":false,"content":"SETOR 09 LIBERADO."},"SIRENE.TXT":{"type":"file","date":"14/10/84","readonly":false,"hidden":false,"content":"G4:160 G4:160 D5:280"}}}}'
      }
    },
    extraCmds: {
      BLOCOS: 'L1: LIVRE | L2: OCUPADO | L3: MANUTENCAO'
    }
  },
  '3037712': {
    id: 'FIN-1984',
    name: 'CAIXA-CENTRAL // COFRE DE AUDITORIA',
    baud: 2400,
    prompt: 'AUD>',
    users: {
      AUDITOR: { pass: 'CONTA84', role: 'op' }
    },
    banner: [
      '----------------------------------------------',
      '  FIN-1984 // ACESSO AUDITADO',
      '----------------------------------------------'
    ],
    files: {
      '1': {
        title: 'EXTRATOS.HEX',
        minRole: 'op',
        content: '43 48 41 56 45 20 44 45 20 52 45 44 45 20 4F 4B'
      },
      '2': {
        title: 'LIMPA_LOG.BAT',
        minRole: 'op',
        content: '@ECHO OFF\nECHO VERIFICANDO INTEGRIDADE...\nPLAY E4:100 G4:100 B4:180'
      }
    },
    extraCmds: {
      STATUS: 'COFRE SELADO | ULTIMO LOTE: 14/10/1984'
    }
  },
  '9194400': {
    id: 'DSP-01',
    name: 'LABORATORIO-DSP // SINTESE E SINAIS',
    baud: 1200,
    prompt: 'DSP>',
    users: {
      TECNICO: { pass: 'ONDA84', role: 'guest' }
    },
    banner: [
      '==============================================',
      '  DSP-01 // BANCO DE SEQUENCIAS',
      '=============================================='
    ],
    files: {
      '1': {
        title: 'ARPEGGIO2.BAS',
        minRole: 'guest',
        content: '10 PRINT "DSP-01"\n20 PLAY "C4:90 E4:90 G4:90 B4:90 C5:240"\n30 END'
      },
      // Exemplo de entrada extra dentro de DSP-01 em systems.js
'2': {
  title: 'LOGBOOK_84.TXT',
  minRole: 'guest',
  content: 'REGISTRO ANTIGO (NAO ATUALIZADO)\nCH04: QUEDA ESPORADICA\nNOTA: VERIFICAR RETRANSMISSAO EM SETOR-B'
}

    },
    extraCmds: {
      CAL: 'TOM DE REFERENCIA: 440Hz (A4)'
    }
  },
  '3700370': {
    id: 'CPD-370',
    name: 'CPD-370 // MAINFRAME TSO-CICS',
    baud: 2400,
    prompt: 'TSO>',
    users: {
      GUEST: { pass: 'TSO84', role: 'guest' },
      OPERADOR: { pass: 'CANAL4', role: 'op' },
      SYSOP: { pass: 'CPD370', role: 'root' }
    },
    banner: [
      '==============================================',
      '  CPD-370 // AMBIENTE TSO-CICS (2400 BAUD)',
      '  ACESSO COMUNIDADE: GUEST / TSO84',
      '=============================================='
    ],
    files: {
      '1': {
        title: 'CORREIO_01.MSG',
        minRole: 'guest',
        content: 'DE: M.COSTA  PARA: TODOS\nASSUNTO: NOVO PACOTE TSO-CICS\nLiberada a imagem CPD370.IMG (ADDR A000 / CHK C94F).\nUse ROMMON VERIFY CPD370.IMG e ROMMON BOOT A000.'
      },
      '2': {
        title: 'CORREIO_02.MSG',
        minRole: 'guest',
        content: 'DE: L.FERREIRA  PARA: BANCADA\nASSUNTO: TELEMETRIA & RADIO\nSAT-84 (808-1984) disponibilizou RT84.IMG (ADDR B000 / CHK 7E10).\nNa faixa SW 10.110 MHz circula pacote FSK (PKTNET.BIN) gravavel em K7.'
      },
      '3': {
        title: 'REF_PFKEYS.DOC',
        minRole: 'guest',
        content: 'TECLAS PF DO CPD-370:\nPF1 AJUDA | PF3 VOLTAR | PF4 CORREIO | PF5 JOBS/SPOOL\nPF6 ARQUIVOS REF | PF12 SAIR PARA ROM-MON'
      },
      '4': {
        title: 'CPD370.IMG',
        minRole: 'guest',
        content: '{"format":"TERMON84_OS_IMG_V1","osId":"CPD370","imageFile":"CPD370.IMG","bootAddr":"A000","version":"3.2","checksum":"C94F","sizeBytes":24576,"label":"CPD-370 TSO-CICS"}'
      }
    },
    extraCmds: {
      JOBS: 'FILA CPD-370: J041 [OK] | J042 [EXECUTANDO] | J043 [AGUARDANDO]',
      SPOOL: 'SPOOL DISPONIVEL: 412 KB (SYSOUT A/B)'
    }
  }
};
