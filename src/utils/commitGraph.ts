// Cálculo de raias (lanes) do gráfico de commits a partir dos hashes dos pais.
//
// Em vez de interpretar o ASCII do `git log --graph` (que cresce sem limite em
// repositórios com muitos merges), as raias são alocadas aqui:
//  - raias livres são reaproveitadas, então a largura é o nº de ramos abertos
//    ao mesmo tempo, não o acumulado;
//  - arestas de merge muito longas (pai a mais de `longEdge` linhas) não ocupam
//    uma raia: viram um "toco" com seta na saída e outro na chegada (estilo gitk);
//  - a linha principal (cadeia de primeiros pais a partir do topo) nunca é
//    cortada, para a branch atual ficar sempre contínua na primeira raia.

export interface LaneRef {
  lane: number;
  color: number;
}

export interface GraphRow {
  /** Raia onde fica o nó do commit. */
  lane: number;
  color: number;
  /** Raias que só atravessam a linha (de cima a baixo). */
  pass: LaneRef[];
  /** Raias que chegam do topo até o nó. */
  up: LaneRef[];
  /** Raias que saem do nó até a base. */
  down: LaneRef[];
  /** Arestas longas que chegam cortadas de cima (cores). */
  stubUp: number[];
  /** Arestas longas que saem cortadas para baixo (cores + hash do pai). */
  stubDown: { color: number; target: string }[];
  isMerge: boolean;
}

export interface GraphOptions {
  /** Distância (em linhas) a partir da qual um merge vira toco. */
  longEdge: number;
}

interface CommitLike {
  hash: string;
  parent_hashes?: string;
}

export function buildCommitGraph(commits: CommitLike[], options: GraphOptions): GraphRow[] {
  const indexOf = new Map<string, number>();
  commits.forEach((c, i) => indexOf.set(c.hash, i));

  // Cadeia de primeiros pais a partir do commit mais recente (linha principal).
  const mainline = new Set<string>();
  let cursor: CommitLike | undefined = commits[0];
  while (cursor && !mainline.has(cursor.hash)) {
    mainline.add(cursor.hash);
    const first: string | undefined = (cursor.parent_hashes || "").split(" ").find(Boolean);
    const idx: number | undefined = first !== undefined ? indexOf.get(first) : undefined;
    cursor = idx !== undefined ? commits[idx] : undefined;
  }

  const lanes: (string | null)[] = [];
  const laneColor: number[] = [];
  const pendingStubs = new Map<string, number[]>();
  let nextColor = 0;

  const rows: GraphRow[] = [];

  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i];
    const parents = (commit.parent_hashes || "").split(" ").filter(Boolean);

    const expecting: number[] = [];
    for (let k = 0; k < lanes.length; k++) {
      if (lanes[k] === commit.hash) expecting.push(k);
    }

    let lane: number;
    let color: number;
    if (expecting.length) {
      lane = expecting[0];
      color = laneColor[lane];
    } else {
      lane = firstFree(lanes, new Set());
      color = nextColor++;
    }

    const pass: LaneRef[] = [];
    for (let k = 0; k < lanes.length; k++) {
      if (lanes[k] !== null && lanes[k] !== commit.hash) {
        pass.push({ lane: k, color: laneColor[k] });
      }
    }
    const up: LaneRef[] = expecting.map((k) => ({ lane: k, color: laneColor[k] }));

    // Raias que terminam neste nó ficam reservadas nesta linha (exceto a do
    // próprio commit), para não desenhar um "<" confuso no mesmo ponto.
    const reserved = new Set<number>(expecting.filter((k) => k !== lane));
    for (const k of expecting) lanes[k] = null;

    const down: LaneRef[] = [];
    const stubDown: { color: number; target: string }[] = [];
    const stubUp = pendingStubs.get(commit.hash) ?? [];
    pendingStubs.delete(commit.hash);

    parents.forEach((parent, j) => {
      const parentIndex = indexOf.get(parent);
      const existing = lanes.indexOf(parent);

      if (parentIndex === undefined) {
        // Pai fora da lista carregada: só indica que continua.
        stubDown.push({ color: j === 0 ? color : nextColor++, target: parent });
        return;
      }

      const isFar = parentIndex - i > options.longEdge;

      if (j === 0 && (mainline.has(commit.hash) || !isFar || existing !== -1)) {
        if (existing !== -1) {
          down.push({ lane: existing, color: laneColor[existing] });
        } else {
          lanes[lane] = parent;
          laneColor[lane] = color;
          down.push({ lane, color });
        }
        return;
      }

      if (existing !== -1) {
        down.push({ lane: existing, color: laneColor[existing] });
        return;
      }

      if (isFar) {
        const stubColor = j === 0 ? color : nextColor++;
        stubDown.push({ color: stubColor, target: parent });
        const list = pendingStubs.get(parent) ?? [];
        list.push(stubColor);
        pendingStubs.set(parent, list);
        return;
      }

      const k = firstFree(lanes, new Set([...reserved, lane]));
      lanes[k] = parent;
      laneColor[k] = nextColor++;
      down.push({ lane: k, color: laneColor[k] });
    });

    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();

    rows.push({
      lane,
      color,
      pass,
      up,
      down,
      stubUp,
      stubDown,
      isMerge: parents.length > 1,
    });
  }

  return rows;
}

function firstFree(lanes: (string | null)[], avoid: Set<number>): number {
  for (let k = 0; k < lanes.length; k++) {
    if (lanes[k] === null && !avoid.has(k)) return k;
  }
  let k = lanes.length;
  while (avoid.has(k)) k++;
  while (lanes.length < k) lanes.push(null);
  return k;
}

/** Maior raia usada em um conjunto de linhas (para calcular a largura). */
export function maxLaneOf(rows: GraphRow[]): number {
  let max = 0;
  for (const r of rows) {
    max = Math.max(max, r.lane);
    for (const p of r.pass) max = Math.max(max, p.lane);
    for (const p of r.up) max = Math.max(max, p.lane);
    for (const p of r.down) max = Math.max(max, p.lane);
  }
  return max;
}
