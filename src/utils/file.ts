export const formatSize = (bytes: number) => {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
};

export function getExtension(filename: string): string {
  const ext = filename.split('.').pop() || '';
  return ext.toLowerCase();
}

export const NON_COMMIT_TYPES = new Set(["http", "https", "ftp", "ftps", "sftp", "ssh", "git", "file", "mailto", "www", "localhost"]);

export function isCommitType(type: string | null | undefined): boolean {
  return Boolean(type) && !NON_COMMIT_TYPES.has(type!.toLowerCase());
}

export const commitColors: Record<string, string> = {
  feat: "text-green-600 dark:text-green-400 font-bold",
  fix: "text-amber-600 dark:text-amber-400 font-bold",
  assets: "text-orange-500 dark:text-orange-400 font-medium",
  docs: "text-blue-500 dark:text-blue-400",
  style: "text-purple-500 dark:text-purple-400",
  refactor: "text-cyan-600 dark:text-cyan-400",
  perf: "text-rose-500 dark:text-rose-400",
  tests: "text-pink-500 dark:text-pink-400",
  build: "text-emerald-600 dark:text-emerald-500",
  chore: "text-slate-500 dark:text-slate-400",
  ci: "text-indigo-500 dark:text-indigo-400",
  ui: "text-yellow-500 dark:text-yellow-400",
  revert: "text-red-600 dark:text-red-500 line-through",
  translate: "text-blue-600 dark:text-blue-400 font-bold",
  error: "text-green-600 dark:text-green-400 font-bold",
  start: "text-green-600 dark:text-green-400 font-bold",
  stop: "text-red-600 dark:text-red-500 font-bold",
  // Game dev
  art: "text-orange-500 dark:text-orange-400 font-medium",
  audio: "text-cyan-500 dark:text-cyan-400 font-medium",
  bal: "text-amber-500 dark:text-amber-400 font-medium",
  shader: "text-violet-500 dark:text-violet-400 font-medium",
  lvl: "text-emerald-500 dark:text-emerald-400 font-medium",
  anim: "text-rose-500 dark:text-rose-400 font-medium",
  // IA / agentes
  ai: "text-[#d97757] font-bold",
  harness: "text-teal-600 dark:text-teal-400 font-bold",
  prompt: "text-lime-600 dark:text-lime-400 font-medium",
  agent: "text-fuchsia-600 dark:text-fuchsia-400 font-medium",
  eval: "text-sky-600 dark:text-sky-400 font-medium"
};

export const tagBaseColors: Record<string, string> = {
  feat: "#16a34a",       // green-600
  fix: "#d97706",        // amber-600
  assets: "#f97316",     // orange-500
  docs: "#3b82f6",       // blue-500
  style: "#a855f7",      // purple-500
  refactor: "#0891b2",   // cyan-600
  perf: "#f43f5e",       // rose-500
  test: "#ec4899",       // pink-500
  tests: "#ec4899",      // pink-500
  build: "#10b981",      // emerald-500
  chore: "#64748b",      // slate-500
  ci: "#6366f1",         // indigo-500
  merge: "#d946ef",      // fuchsia-500
  revert: "#dc2626",     // red-600
  translate: "#2563eb",  // blue-600
  error: "#16a34a",      // green-600
  start: "#16a34a",      // green-600
  stop: "#dc2626",       // red-600
  ui: "#fbbf24",         // yellow-600
  other: "#94a3b8",      // gray-400
  // Gamedev
  art: "#f97316",        // orange-500 (Vibrante para arte)
  audio: "#06b6d4",      // cyan-500 (Ondas sonoras)
  bal: "#f59e0b",        // amber-500 (Equilíbrio/Ajuste)
  shader: "#8b5cf6",     // violet-500 (Efeitos visuais)
  lvl: "#10b981",        // emerald-500 (Cenários),
  anim: "#f43f5e",       // rose-500 (Animações)
  // IA / agentes
  ai: "#d97757",         // terracota (cor do Claude)
  harness: "#14b8a6",    // teal-500 (CLAUDE.md, skills, hooks, config do agente)
  prompt: "#65a30d",     // lime-600 (prompts)
  agent: "#c026d3",      // fuchsia-600 (agentes / subagentes)
  eval: "#0284c7"        // sky-600 (avaliações de modelo)
};

export const LANGUAGE_GROUPS: Record<string, string> = {
  // TypeScript
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  // JavaScript
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jade: "JavaScript",
  ejs: "Ejs",
  // Rust
  rs: "Rust",
  toml: "Rust",
  // Blood
  blood: "Blood",
  go: "Go",
  mod: "Go",
  sum: "Go",
  py: "Python",
  pyw: "Python",
  pyc: "Python",
  java: "Java",
  jsp: "Java",
  rb: "Ruby",
  rbx: "Ruby",
  "ruby-version": "Ruby",
  "ruby-gemset": "Ruby",
  rake: "Ruby",
  gemspec: "Ruby",
  ru: "Ruby",
  erb: "Ruby",
  godot: "GDScript",
  gd: "GDScript",
  tscn: "Scene",
  res: "Resource",
  tres: "Resource",
  uid: "Resource",
  gdshader: "Resource",
  cfg: "Config",
  targets: "Config",
  props: "Config",
  cs: "C#",
  csproject: "C#",
  vcxproj: "C#",
  csproj: "C#",
  cshtml: "C#",
  razor: "C#",
  t4: "C#",
  sln: "C#",
  slnx: "C#",
  c: "C",
  cpp: "C++",
  hpp: "C++",
  h: "C++",
  cc: "C++",
  cxx: "C++",
  hh: "C++",
  hxx: "C++",
  asp: "Asp",
  aspx : "Aspx",
  asax: "Asax",
  vbs: "VBScript",
  oca: "VBScript",
  // Andoird
  kt: "Kotlin",
  kts: "Kotlin",
  // Effekser
  efk: "Effekser",
  efkefc: "Effekser",
  efkpkg: "Effekser",
  efkproj: "Effekser",
  efkmodel: "Effekser",
  efkmat: "Effekser",
  efkmatd: "Effekser",
  efkcurve: "Effekser",
  // Dart
  dart: "Dart",
  // Swift
  swift: "Swift",
  xib: "Swift",
  playground: "Swift",
  storyboard: "Swift",
  // PHP
  php: "PHP",
  phpt: "PHP",
  phtml: "PHP",
  phps: "PHP",
  // Frameworks
  svelte: "Svelte",
  vue: "Vue",
  astro: "Astro",
  // Assembly
  asm: "Assembly",
  wasm: "WebAssembly",
  wat: "WebAssembly",
  wast: "WebAssembly",
  // Shaders (WebGPU)
  wgsl: "WGSL",
  // Styles
  css: "CSS",
  sass: "CSS",
  scss: "SCSS",
  less: "CSS",
  // Outros
  html: "HTML",
  htm: "HTML",
  htc: "HTML",
  ghtml: "HTML",
  hbs: "HTML",
  makefile: "MakeFile",
  dockerfile: "Dockerfile",
  graphql: "GraphQL",
  graphqls: "GraphQL",
  sql: "SQL",
  db: "Db",
  bat: "Bat",
  cmd: "Bat",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  psm1: "PowerShell",
  ex: "Elixir",
  exs: "Elixir",
  heex: "Elixir",
  pl: "Perl",
  pm: "Perl",
  r: "R",
  lisp: "Lisp",
  el: "Lisp",
  coffee: "Coffee",
  lua: "Lua",
  julia: "Julia",
  robot: "Robot",
  resource: "Robot",
  nsi: "NSIS",
  nsh: "NSIS",
  ttf: "Font",
  woff: "Font",
  woff2: "Font",
  otf: "Font",
  eot: "Font",
  swf: "Adobe Flash",
  swc: "Adobe Flash",
  psd: "Adobe Photoshop",
  json: "Json",
  config: "Config",
  conf: "Config",
  settings: "Config",
  asa: "Config",
  properties: "Config"
};

export const INFERENCE_RULES: Record<string, string[]> = {
  merge: ["merge", "mesclagem"],
  // Antes das regras genéricas: "atualiza CLAUDE.md" é harness, não fix/docs.
  harness: ["harness", "claude.md", "agents.md", ".claude/", "skill.md", "copilot-instructions", ".cursorrules", "subagent", "subagente"],
  prompt: ["prompt"],
  eval: ["evals", "evaluation"],
  ai: ["claude", "anthropic", "copilot", "chatgpt", "openai", "gemini", "llm", "inteligência artificial", "inteligencia artificial", "artificial intelligence", "gerado por ia", "generated by ai"],
  tests: ["test", "spec", "coverage"],
  style: ["debugger", "css", "identa"],
  chore: ["event", "chord", "environ", ".config", "global", "build", "dependen", "depen", "release", "version", "versão"],
  ui: ["layout", "tela", "visual", "css", "color", "ux", "fundo", "font"],
  assets: ["image", "img", "icon", "video", "vídeo", "svg", "font"],
  anim: ["animma", "animação"],
  fix: ["ajuste", "fix", "corrig", "bug", "erro", "consert", "resolv", "patch", "correc", "correç", "att", "remoç", "remov", "hotfix", "update"],
  feat: ["adicao", "adiç", "novo", "new", "add", "cria", "implement", "feat", "improve", "finaliza"],
  docs: ["doc", "readme", "ajuda", "help", "coment", "text", "logs"],
  refactor: ["refactor", "limpeza", "clean", "melhoria", "otimiz"],
  translate: ["traduc", "traduç", "translate", "idioma", "i18n", "pt", "en", "es"],
};

export const TAG_MAPPING: Record<string, string> = {
  // Assets
  assts: "assets",
  asets: "assets",
  asset: "assets",
  asssets: "assets",
  static: "assets",
  // Features
  feature: "feat",
  ft: "feat",
  fet: "feat",
  featt: "feat",
  feta: "feat",
  fewat: "feat",
  bcfmarkup: "feat",
  // Fixes
  bug: "fix",
  fixed: "fix",
  hotfix: "fix",
  fixx: "fix",
  // Tests
  test: "tests",
  testing: "tests",
  unit: "tests",
  // Docs
  doc: "docs",
  documentation: "docs",
  readme: "docs",
  // Refactor
  refactoring: "refactor",
  ref: "refactor",
  // UI
  uit: "ui",
  // Chore
  chores: "chore",
  chord: "chore",
  // Translate
  i18n: "translate",
  transalte: "translate",
  traducao: "translate",
  traduc: "translate",
  // Outros
  srtle: "other",
  other: "other",
  // Audio
  adio: "audio",
  som: "audio",
  music: "audio",
  wav: "audio",
  ogg: "audio",
  mp3: "audio",
  // art
  sfx: "art",
  fbx: "art",
  shaders: "art",
  // lvl
  map: "lvl",
  pref: "lvl",
  tscn: "lvl",
  // IA / agentes
  ia: "ai",
  llm: "ai",
  ml: "ai",
  genai: "ai",
  claude: "ai",
  copilot: "ai",
  gpt: "ai",
  harnes: "harness",
  harnesses: "harness",
  skill: "harness",
  skills: "harness",
  prompts: "prompt",
  agents: "agent",
  subagent: "agent",
  agente: "agent",
  evals: "eval",
  evaluation: "eval"
};

// Cores baseadas no NOME DO GRUPO agora
export const GROUP_COLORS: Record<string, string> = {
  "TypeScript": "#3178c6",
  "JavaScript": "#f1e05a",
  "Ejs": "#9e2e4f",
  "Rust": "#dea584",
  "Blood": "#dc1f3a",
  "CSS": "#563d7c",
  "SCSS" : "#c6538c",
  "HTML": "#e34c26",
  "PHP": "#4f5d95",
  "Go": "#41acd5",
  "C#": "#178600",
  "C": "#a8b9cc",
  "C++": "#f34b7d",
  "Asp": "#6a40fd",
  "Aspx": "#6a40fd",
  "Asax": "#6a40fd",
  "VBScript": "#145cab",
  "Kotlin": "#746ff3",
  "Effekser": "#ff6f61",
  "Python": "#3572A8",
  "Java": "#b07219",
  "Ruby": "#701516",
  "Julia": "#f3705a",
  "Lua": "#000080",
  "GDScript": "#355570",
  "Scene": "#8e7cc3",
  "Resource": "#41b375",
  "Svelte": "#ff3e00",
  "Vue": "#2c3e50",
  "Astro": "#ff5a03",
  "Robot": "#00C0B5",
  "NSIS": "#2d7ab8",
  "MakeFile": "#427819",
  "Dart": "#4fb6f2",
  "Swift": "#e84d31",
  "Dockerfile": "#384d54",
  "GraphQL": "#e10098",
  "SQL": "#e38c00",
  "Db": "#e38c00",
  "Bat": "#1f1f1f",
  "Shell": "#89e051",
  "PowerShell": "#012456",
  "Elixir": "#6e4a7e",
  "Perl": "#0298c3",
  "R": "#198ce7",
  "Lisp": "#3fb68b",
  "Font": "#f7e03d",
  "Adobe Flash": "#f7e03d",
  "Adobe Photoshop": "#3a86ff",
  "Json": "#51aff7",
  "Assembly": "#3053a5",
  "WebAssembly": "#5d58ea",
  "WGSL": "#1a5e9a",
  "Coffee": "#6f4c3e",
  "Config": "#555555",
  "Other": "#8b949e"
};

// --- LISTA NEGRA: Extensões que NÃO devem aparecer no gráfico ---
export const IGNORED_EXTENSIONS = [
  // Imagens
  'png', 'icns', 'bmp', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp', 'glb', 'art', 'tpl', 'blend',
  // Binários e outros
  'exe', 'dll', 'so', 'lock', 'bin', 'ttf', 'woff', 'woff2', 'mp4', "mp3", "ogg", 'avi', 'mov', 'zip', 'log', 'map', 'brotli', 'br', 'mem',
  'pdf', 'docx', 'xlsx', 'DS_Store',  'yml', 'yaml', 'env', 'env.local', 'env.development', 'env.production', 'info', 'pak',
  'md', 'markdown', 'txt', 'rtf', 'csv', 'tsv', 'log', 'lock', 'bin', 'iso', 'dmg', 'app', 'apk', 'jar', 'war', 'ear', 'txt', 'log',
  'rar', 'tar', 'gz', '7z', 'wxl', 'xlsx', 'pptx', 'key', 'numbers', 'pages', 'xml', 'xaml', 'ds_store', 'nfo', 'def', 'filters',
  // Configurações e Metadados
  'gitignore', 'gitattributes', 'gitkeep', 'editorconfig', 'eslintignore', 'prettierignore', 'http', 'dockerignore',
  'dcproj', 'original', 'pubxml', 'cer', 'dep', 'babelrc', 'appcache', 'desktop',
  // Outros arquivos de configuração comuns
  'vscode', 'idea', 'sublime-project', 'sublime-workspace', 'sqlproj', 'rxsl', 'xap', 'cab', 'defaults', "example", "properties", 'rules',
  'suo', 'user', 'userosscache', 'slnvb', 'psd1', 'vsix', 'vsixmanifest', 'appxmanifest', 'appxbundle', 'appxupload', "pro",
  'msi', 'exe', 'pfx', 'ocx', 'browserslistrc', 'ini', 'old', 'new', 'lic', 'log', 'bak', 'backup', 'temp', 'cache', 'dist', 'out', 'build', 'target', 'obj',
  // Godot
  'import', 'gdc', 'precomp', 'uid', 'pck', 'tmp', 'config', 'dll', 'resx', 'bcmap', 'js_34343', 'diz', 'depren',
  // Binários e artefatos de build/debug (.lib, .pdb etc. não são código-fonte)
  'lib', 'pdb', 'nupkg', 'mpp', 'rsp', 'transform',
  // Partituras (MusicXML e MuseScore)
  'musicxml', 'mxl', 'mscz', 'mscx',
  // Certificados e assinaturas digitais
  'p7s',
  // Controle de versão legado e arquivos de configuração de ferramentas/linters
  'vspscc', 'vssscc', 'gitmodules', 'mailmap', 'npmignore',
  'jshintrc', 'jshintignore', 'htmllintrc', 'eslintrc', 'manifest', 'orderedtest', 'xdt',
  // Modelos 3D / CAD / BIM (não são código, são assets binários como .fbx/.glb)
  'dae', 'xkt', 'gltf', 'ifc', 'ifcx',
  // Imagens e documentos binários adicionais
  'cur', 'jfif', 'xls',
  // Dados opacos/criptografados
  'enc',
  // Assinaturas/chaves PGP em ASCII (.asc), imagens TIFF, templates e config do Prettier
  'asc', 'tif', 'tiff', 'template', 'prettierrc',
  // Artefatos de compilação (Rust/Cargo, C/C++, MSVC)
  'o', 'a', 'rlib', 'rmeta', 'exp', 'ilk', 'idb', 'pch', 'gch', 'dylib', 'd', 'timestamp', 'cargo-lock', 'tag', 'inc'
];

export const BUILD_OUTPUT_DIRS = ['node_modules', 'target', 'bin', 'obj', '.godot', '.import'];

export function findBuildOutputRoots(paths: string[]): string[] {
  const roots = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    const name = (parts[parts.length - 1] || '').toLowerCase();
    if (name === 'cachedir.tag' || name === '.rustc_info.json') {
      if (parts.length > 1) roots.add(parts.slice(0, -1).join('/'));
      continue;
    }
    if (name === '.cargo-lock' && parts.length > 2) {
      roots.add(parts.slice(0, -2).join('/'));
      continue;
    }
    const markerIndex = parts.findIndex(part => part === '.fingerprint' || part === 'incremental');
    if (markerIndex > 1) roots.add(parts.slice(0, markerIndex - 1).join('/'));
  }
  return [...roots];
}

export function isBuildOutputPath(path: string, roots: string[] = []): boolean {
  const parts = path.toLowerCase().split('/');
  const isOutputDir = (part: string, index: number) =>
    BUILD_OUTPUT_DIRS.includes(part) && !(part === 'bin' && parts[index - 1] === 'src');
  if (parts.slice(0, -1).some(isOutputDir)) return true;
  return roots.some(root => path === root || path.startsWith(root + '/'));
}

export const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
export const PREVIEW_MAX_LINES = 1000;

export const UNSUPPORTED_EXTENSIONS = [
  '.zip', '.rar', '.7z', '.tar', '.gz', '.exe', '.bin', '.dll', '.so', '.dylib',
  '.o', '.a', '.rlib', '.rmeta', '.exp', '.lib', '.pdb', '.ilk', '.idb', '.pch', '.gch',
  '.mp4', '.mkv', '.mov', '.mp3', '.ogg', '.wav', '.avi', '.webm',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.ds_store', '.ifc', '.bim', '.rvt', '.rfa', '.nwd', '.nwc',
  '.blend', '.fbx', '.obj', '.gltf', '.glb', '.3d', '.3dm', '.3mf', '.x3d', '.3ds', '.max', '.ma', '.mb',
  '.step', '.stp', '.iges', '.igs', '.dwg', '.dxf', '.e57', '.las', '.laz',
  '.psd', '.ai', '.skp', '.dae', '.stl'
];

export function isUnsupportedPreviewFile(filename: string): boolean {
  const normalized = filename.toLowerCase();
  return UNSUPPORTED_EXTENSIONS.some(extension => normalized.endsWith(extension));
}

/**
 * Programas, scripts e bibliotecas: não são abertos no aplicativo padrão, porque abrir
 * seria executar. O backend (`default_app.rs`) tem a mesma lista e é quem garante.
 */
const NOT_OPENABLE_EXTENSIONS = [
  'exe', 'msi', 'msix', 'appx', 'com', 'scr', 'pif', 'cpl', 'msc', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js',
  'jse', 'wsf', 'wsh', 'hta', 'reg', 'lnk', 'url', 'inf', 'chm', 'jar', 'jnlp', 'sh', 'bash', 'zsh', 'run', 'bin',
  'appimage', 'desktop', 'deb', 'rpm', 'flatpakref', 'app', 'command', 'pkg', 'dmg', 'apk', 'py', 'pyw', 'pl', 'rb', 'dll', 'so',
  'dylib', 'o', 'a', 'lib', 'pdb', 'class', 'pyc', 'wasm',
];

export function canOpenInDefaultApp(filename: string): boolean {
  const name = filename.split(/[\\/]/).pop() ?? '';
  return name.lastIndexOf('.') > 0 && !NOT_OPENABLE_EXTENSIONS.includes(getExtension(name));
}

/** Extensões de áudio que o player embutido consegue reproduzir. */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'weba'];

export function isAudioFile(filename: string): boolean {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return filename.includes('.') && AUDIO_EXTENSIONS.includes(extension);
}
