/**
 * Calendário de vacinação da criança do SUS (Programa Nacional de Imunizações),
 * do nascimento aos 15 meses, conferido em dez/2026 em
 * https://www.gov.br/saude/pt-br/vacinacao/calendario
 *
 * O app só ajuda a lembrar e a marcar o que foi tomado: a caderneta e a
 * unidade de saúde mandam. Quando o Ministério muda o calendário (ele muda
 * quase todo ano), é aqui que se atualiza. A pneumocócica fica sem a valência
 * (10 ou 20) porque ela tem mudado entre as doses na transição do SUS.
 */

export const FONTE_VACINAS = 'https://www.gov.br/saude/pt-br/vacinacao/calendario';

/** `meses`: idade em que a dose é indicada. `id` é o que fica salvo no registro. */
export const VACINAS = [
  { id: 'bcg', meses: 0, nome: 'BCG', dose: 'dose única' },
  { id: 'hepb-0', meses: 0, nome: 'Hepatite B', dose: 'ao nascer' },

  { id: 'penta-1', meses: 2, nome: 'Penta (DTP + Hib + Hepatite B)', dose: '1ª dose' },
  { id: 'vip-1', meses: 2, nome: 'Poliomielite inativada (VIP)', dose: '1ª dose' },
  { id: 'rota-1', meses: 2, nome: 'Rotavírus', dose: '1ª dose' },
  { id: 'pneumo-1', meses: 2, nome: 'Pneumocócica', dose: '1ª dose' },

  { id: 'menc-1', meses: 3, nome: 'Meningocócica C', dose: '1ª dose' },

  { id: 'penta-2', meses: 4, nome: 'Penta (DTP + Hib + Hepatite B)', dose: '2ª dose' },
  { id: 'vip-2', meses: 4, nome: 'Poliomielite inativada (VIP)', dose: '2ª dose' },
  { id: 'rota-2', meses: 4, nome: 'Rotavírus', dose: '2ª dose' },
  { id: 'pneumo-2', meses: 4, nome: 'Pneumocócica', dose: '2ª dose' },

  { id: 'menc-2', meses: 5, nome: 'Meningocócica C', dose: '2ª dose' },

  { id: 'penta-3', meses: 6, nome: 'Penta (DTP + Hib + Hepatite B)', dose: '3ª dose' },
  { id: 'vip-3', meses: 6, nome: 'Poliomielite inativada (VIP)', dose: '3ª dose' },
  { id: 'gripe-1', meses: 6, nome: 'Influenza (gripe)', dose: '1ª dose; a 2ª vem 30 dias depois na primeira vez' },
  { id: 'covid-1', meses: 6, nome: 'Covid-19', dose: '1ª dose' },

  { id: 'covid-2', meses: 7, nome: 'Covid-19', dose: '2ª dose' },

  { id: 'covid-3', meses: 9, nome: 'Covid-19', dose: '3ª dose' },
  { id: 'fa-1', meses: 9, nome: 'Febre amarela', dose: '1ª dose' },

  { id: 'pneumo-r', meses: 12, nome: 'Pneumocócica', dose: 'reforço' },
  { id: 'menacwy', meses: 12, nome: 'Meningocócica ACWY', dose: 'dose única' },
  { id: 'scr-1', meses: 12, nome: 'Tríplice viral (sarampo, caxumba, rubéola)', dose: '1ª dose' },

  { id: 'dtp-r1', meses: 15, nome: 'DTP', dose: '1º reforço' },
  { id: 'vip-r1', meses: 15, nome: 'Poliomielite inativada (VIP)', dose: '1º reforço' },
  { id: 'scr-2', meses: 15, nome: 'Tríplice viral', dose: '2ª dose' },
  { id: 'varicela-1', meses: 15, nome: 'Varicela (catapora)', dose: '1ª dose' },
  { id: 'hepa', meses: 15, nome: 'Hepatite A', dose: 'dose única' },
];

/** "Ao nascer", "2 meses", "12 meses". */
export function rotuloIdade(meses) {
  return meses === 0 ? 'Ao nascer' : `${meses} ${meses === 1 ? 'mês' : 'meses'}`;
}

/** Dia (timestamp, meia-noite local) em que o bebê completa `meses` meses. */
export function dataDaIdade(birth, meses) {
  if (!birth) return null;
  const d = new Date(`${birth}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setMonth(d.getMonth() + meses);
  return d.getTime();
}

/**
 * Situação de cada dose: 'tomada', 'atrasada' (a idade já passou há mais de
 * 30 dias), 'agora' (idade chegou ou chega em até 14 dias) ou 'futura'.
 * `tomadas`: Map id -> timestamp do registro.
 */
export function situacao(birth, tomadas, agora = Date.now()) {
  const DIA = 86400000;
  return VACINAS.map((v) => {
    const quando = dataDaIdade(birth, v.meses);
    let estado = 'futura';
    if (tomadas.has(v.id)) estado = 'tomada';
    else if (quando != null && agora - quando > 30 * DIA) estado = 'atrasada';
    else if (quando != null && quando - agora <= 14 * DIA) estado = 'agora';
    return { ...v, quando, estado, tomadaEm: tomadas.get(v.id) || null };
  });
}
