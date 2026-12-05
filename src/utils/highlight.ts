import { getExtension } from "./file";

/**
 * Strings em que a barra invertida escapa a aspa ("diz \"oi\"" é UMA string).
 * Sem isso, a string terminava no primeiro \" e o resto da linha perdia a cor.
 */
const ESCAPED_DOUBLE = String.raw`"(?:[^"\\]|\\.)*"`;
const ESCAPED_SINGLE = String.raw`'(?:[^'\\]|\\.)*'`;
const ESCAPED_BACKTICK = "`(?:[^`\\\\]|\\\\.)*`";
/** Linguagens em que "\" é um caractere comum e a aspa se escapa dobrando: 'It''s', "diz ""oi""". */
const DOUBLED_DOUBLE = String.raw`"(?:[^"]|"")*"`;
const DOUBLED_SINGLE = String.raw`'(?:[^']|'')*'`;
const NO_BACKSLASH_ESCAPE_EXTENSIONS = ["asp", "vb", "vbs", "bas", "pas", "dpr", "dpk", "delphi", "sql", "bat", "cmd", "ps1", "psm1"];

/** Regex de strings (aspas simples e duplas) de acordo com a linguagem. */
export function stringRegexFor(ext: string): RegExp {
    if (NO_BACKSLASH_ESCAPE_EXTENSIONS.includes(ext)) return new RegExp(`(${DOUBLED_DOUBLE}|${DOUBLED_SINGLE})`, "g");
    // C#: @"C:\pasta\" e $@"..." não usam a barra como escape.
    if (ext === "cs") return new RegExp(String.raw`((?:\$?@|@\$)"(?:[^"]|"")*"|${ESCAPED_DOUBLE}|${ESCAPED_SINGLE})`, "g");
    // Rust: aspas simples só para caracteres ('a', '\n', '\u{1F600}'); senão o lifetime &'a vira string.
    if (ext === "rs") return new RegExp(String.raw`(${ESCAPED_DOUBLE}|'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\])')`, "g");
    return new RegExp(`(${ESCAPED_DOUBLE}|${ESCAPED_SINGLE})`, "g");
}

const keywordMap: Record<string, string[]> = {
    js: ['const', 'let', 'async', 'await', 'return', 'export', 'import', 'from', 'default', 'function', 'class', 'if', 'else'],
    ts: ['const', 'let', 'async', 'await', 'return', 'type', 'interface', 'enum', 'readonly', 'public', 'private', 'protected',
        'import', 'from', 'declare', 'module', 'namespace', 'export', 'function', 'if', 'else', 'try', 'catch', 'get', 'this.', 'class'],
    rs: ['pub', 'fn', 'match', 'impl', 'mut', 'use', 'let', 'const', 'static', 'return', 'mod', 'crate', 'async', 'await',
        'if', 'else', 'for', 'in', 'while', 'loop', 'break', 'continue', 'struct', 'enum', 'trait', 'type', 'where',
        'as', 'ref', 'move', 'dyn', 'unsafe', 'extern', 'super', 'self', 'Self'],
    go: ['func', 'chan', 'defer', 'go', 'select', 'package', 'type', 'struct', 'interface', 'map', 'range', 'if', 'else', 'for', 'return', 'var'],
    java: [
        'public', 'private', 'protected', 'static', 'final', 'class', 'interface', 'enum',
        'void', 'extends', 'implements', 'new', 'return', 'if', 'else', 'for', 'while',
        'try', 'catch', 'finally', 'throw', 'throws', 'instanceof', 'synchronized', 'volatile', 'package', 'import'
    ],
    kt: [
        'public', 'private', 'protected', 'static', 'final', 'class', 'interface', 'enum', 'init', 'var',
        'void', 'extends', 'implements', 'new', 'return', 'if', 'else', 'for', 'while', 'val', 'fun', 'by',
        'try', 'catch', 'finally', 'throw', 'throws', 'instanceof', 'synchronized', 'volatile', 'package', 'import'
    ],
    cs: [
        'public', 'private', 'internal', 'protected', 'static', 'readonly', 'partial', 'class', 'interface', 'struct', 'enum',
        'void', 'async', 'await', 'task', 'var', 'new', 'return', 'if', 'else', 'foreach', 'using', 'namespace', 'get', 'set',
        'try', 'catch', 'finally', 'throw', 'override', 'virtual', 'abstract', 'base', 'this'
    ],
    rb: [
        'def', 'end', 'class', 'module', 'if', 'else', 'elsif', 'unless', 'while', 'until',
        'for', 'in', 'do', 'yield', 'self', 'super', 'return', 'begin', 'rescue', 'ensure',
        'case', 'when', 'then', 'attr_accessor', 'attr_reader', 'attr_writer', 'include', 'extend'
    ],
    php: [
        'public', 'private', 'protected', 'static', 'final', 'class', 'interface', 'trait',
        'function', 'return', 'if', 'else', 'elseif', 'foreach', 'as', 'while', 'do', 'for',
        'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new',
        'namespace', 'use', 'extends', 'implements', 'abstract', 'echo', 'die', 'exit'
    ],
    py: ['def', 'class', 'import', 'from', 'as', 'if', 'else', 'elif', 'return', 'None', 'True', 'False', 'for', 'in'],
    asp: [
        'If', 'Then', 'Else', 'ElseIf', 'End', 'For', 'Each', 'In', 'Next', 'While', 'Wend',
        'Select', 'Case', 'Function', 'Sub', 'Class', 'Public', 'Private', 'Dim', 'Set',
        'New', 'Nothing', 'True', 'False', 'Option', 'Explicit', 'On', 'Error', 'Resume'
    ],
    gd: [
        'extends', 'class_name', 'enum', 'const', 'var', 'onready', 'export', 'setget',
        'func', 'static', 'return', 'if', 'elif', 'else', 'for', 'while', 'match', 'break',
        'continue', 'pass', 'yield', 'await', 'assert', 'self', 'tool', 'signal', 'breakpoint'
    ],
    css: ['@media', '@import', '@include', '@extend', '@mixin', '@keyframes', 'important'],
    scss: ['@media', '@import', '@include', '@extend', '@mixin', '@keyframes', '@if', '@else', '@for', '@each'],
    less: ['@import', '@plugin', '@media'],
    md: [], json: []
};

const hunkHeaderPattern = { 
    name: "hunk-header", 
    regex: /^(@@\s.*?\s@@)\s*(.*)/g, 
    formatter: (_m: string, coords: string, funcContext: string) =>
        `<span class="text-blue-400/50 font-mono text-[10px] mr-4">${coords}</span>` +
        `<span class="text-blue-300/90 font-semibold">${funcContext}</span>`
};

const mdPatterns = [
    hunkHeaderPattern,
    // Títulos (Markdown Headers)
    { 
        name: "md-header", 
        regex: /^(#+\s.*)/g, 
        class: "text-blue-500 dark:text-blue-400 font-bold" 
    },
    // Links [text](url)
    { 
        name: "md-link", 
        regex: /(\[.*?\])(\(.*?\))/g, 
        formatter: (_m: string, p1: string, p2: string) =>
        `<span class="text-teal-500">${p1}</span><span class="text-gray-400 text-xs">${p2}</span>`
    },
    // Bold/Italic
    { 
        name: "md-emphasis", 
        regex: /(\*\*.*?\*\*|\*.*?\*|__.*?__|_.*?_)/g, 
        class: "text-orange-400 font-semibold" 
    },
    // Inline Code `code`
    { 
        name: "md-code", 
        regex: /(`.*?`)/g, 
        class: "bg-gray-200 dark:bg-gray-800 rounded px-1 text-pink-500" 
    }
];

const jsonPatterns = [
    hunkHeaderPattern,
    // Comentários e strings na MESMA regra: quem começa primeiro ganha. Assim
    // "https://x" não vira comentário e um \" dentro da string não a encerra.
    {
        name: "json-string-or-comment",
        regex: new RegExp(`(${ESCAPED_DOUBLE})(\\s*:)?|(\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/)`, "g"),
        formatter: (match: string, literal?: string, colon?: string) => {
            if (!literal) return `<span class="text-green-500 italic">${match}</span>`;
            if (colon) {
                return `<span class="text-blue-500 dark:text-sky-400 font-medium">${literal}</span>`
                    + colon.replace(":", `<span class="text-gray-500 dark:text-gray-400">:</span>`);
            }
            return `<span class="text-amber-600 dark:text-orange-400">${literal}</span>`;
        },
    },
    { 
        name: "json-constant", 
        regex: /\b(true|false|null|-?\d+(\.\d+)?)\b/g, 
        class: "text-orange-500" 
    },
    { 
        name: "json-punct", 
        regex: /[{}[\],:]/g, 
        class: "text-gray-500 dark:text-gray-400" 
    }
];

const ymlPatterns = [
    hunkHeaderPattern,
    // 1. Comentários (YAML usa #)
    { 
        name: "yml-comment", 
        regex: /(#.*)/g, 
        class: "text-gray-500 italic" 
    },
    // 2. Chaves (Keys) - Tudo que vem antes de ":"
    // Captura "key:", "- key:" ou chaves com espaços
    { 
        name: "yml-key", 
        regex: /(^\s*-?\s*)([a-zA-Z0-9_-]+)(?=\s*:)/g, 
        formatter: (_m: string, p1: string, p2: string) =>
            `${p1}<span class="text-blue-500 dark:text-sky-400 font-medium">${p2}</span>`
    },
    // 3. Valores de String (entre aspas)
    { 
        name: "yml-string", 
        regex: new RegExp(`(${ESCAPED_DOUBLE}|${DOUBLED_SINGLE})`, "g"), 
        class: "text-amber-600 dark:text-orange-400" 
    },
    // 4. Âncoras e Aliases (Muito comuns em YAML avançado: & e *)
    { 
        name: "yml-anchor", 
        regex: /([&*][a-zA-Z0-9_-]+)/g, 
        class: "text-purple-500 font-bold" 
    },
    // 5. Valores Booleanos, Números e Null
    { 
        name: "yml-constant", 
        regex: /\b(true|false|yes|no|null|nil|-?\d+(\.\d+)?)\b/gi, 
        class: "text-orange-500" 
    },
    // 6. Traço de Lista (-)
    { 
        name: "yml-list-bullet", 
        regex: /(^\s*-\s+)/g, 
        class: "text-fuchsia-500 font-bold" 
    }
];

const gitignorePatterns = [
    hunkHeaderPattern,
    // 1. Comentários
    { 
        name: "git-comment", 
        regex: /(#.*)/g, 
        class: "text-green-500 italic" 
    },
    // 2. Negações (Padrões que começam com !)
    { 
        name: "git-negation", 
        regex: /^(!.*)/g, 
        class: "text-orange-500 font-bold" 
    },
    // 3. Diretórios (Terminam com /)
    { 
        name: "git-folder", 
        regex: /(.+\/)$/gm, 
        class: "text-blue-400 dark:text-sky-400" 
    },
    // 4. Wildcards (* e **)
    { 
        name: "git-wildcard", 
        regex: /(\*\*|\*)/g, 
        class: "text-fuchsia-500 font-bold" 
    }
];

const makefilePatterns = [
    hunkHeaderPattern,
    // 1. Comentários
    { 
        name: "make-comment", 
        regex: /(#.*)/g, 
        class: "text-green-500 italic" 
    },
    // 2. Alvos (Targets) - Ex: "build:", "clean:"
    { 
        name: "make-target", 
        regex: /(^[a-zA-Z0-9_-]+)(?=\s*:)/gm, 
        class: "text-blue-500 dark:text-sky-400 font-bold" 
    },
    // 3. Variáveis - Ex: $(CC), $(FLAGS) ou VAR = value
    { 
        name: "make-var", 
        regex: /(\$\([a-zA-Z0-9_-]+\)|[a-zA-Z0-9_-]+(?=\s*[+?:]?=))/g, 
        class: "text-yellow-600 dark:text-orange-300" 
    },
    // 4. Comandos especiais e Funções (wildcard, shell, ifeq)
    { 
        name: "make-func", 
        regex: /\b(wildcard|shell|foreach|if|ifeq|ifneq|else|endif|include)\b/g, 
        class: "text-fuchsia-500" 
    },
    // 5. Macros automáticos ($@, $<, $^)
    { 
        name: "make-macro", 
        regex: /(\$[@<^])(?![\w])/g, 
        class: "text-red-400 font-bold" 
    }
];

const stylePatterns = [
    hunkHeaderPattern,
    // 1. Comentários (CSS suporta /* */, SCSS/LESS também //)
    { name: "comment", regex: /(\/\/.*|\/\*[\s\S]*?\*\/)/g, class: "text-green-600 dark:text-green-500 italic" },

    // 2. Variáveis (ex: $var no SCSS, @var no LESS, --var no CSS)
    { name: "style-var", regex: /([$@]|--)[a-zA-Z0-9_-]+/g, class: "text-teal-500 dark:text-teal-300" },

    // 3. Seletores (id, classe, tag) - Tudo que vem antes de {
    { name: "selector", regex: /([.#]?[a-zA-Z0-9_-]+)(?=\s*[,{])/g, class: "text-yellow-600 dark:text-yellow-300 font-medium" },

    // 4. Propriedades (ex: color, margin-top) - Antes do :
    { name: "property", regex: /\b([a-z-]+)(?=\s*:)/gi, class: "text-blue-500 dark:text-sky-400" },

    // 5. Valores de Cores (Hexadecimal)
    { name: "color", regex: /(#[0-9a-fA-F]{3,8})/g, class: "text-orange-400 font-mono border-b border-orange-400/30" },

    // 6. Valores Numéricos e Unidades (ex: 10px, 1.5rem, 100%)
    { name: "unit", regex: /\b(\d+(\.\d+)?)(px|rem|em|vh|vw|%|s|ms|fr|deg)\b/g, class: "text-orange-500" },

    // 7. Strings (em URLs ou content)
    { name: "string", regex: new RegExp(`(${ESCAPED_DOUBLE}|${ESCAPED_SINGLE})`, "g"), class: "text-amber-600 dark:text-orange-400" },

    // 8. Pontuação Relevante
    { name: "punct", regex: /[{}();]/g, class: "text-gray-500" }
];

const graphqlPatterns = [
    hunkHeaderPattern,
    // 1. Comentários (#)
    { 
        name: "gql-comment", 
        regex: /(#.*)/g, 
        class: "text-green-500 italic" 
    },
    // 2. Keywords de Estrutura (type, input, enum, schema, scalar, union, interface, extend)
    { 
        name: "gql-keyword", 
        regex: /\b(type|input|enum|schema|scalar|union|interface|extend|query|mutation|subscription|directive)\b/g, 
        class: "text-fuchsia-500 dark:text-purple-400 font-bold" 
    },
    // 3. Tipos Escalares e Tipos com ! (String, ID, Int, Float, Boolean)
    { 
        name: "gql-type", 
        regex: /\b(String|ID|Int|Float|Boolean)\b(!?)|(?<=:\s*)([A-Z][a-zA-Z0-9_]+)(!?)/g, 
        class: "text-teal-500 dark:text-teal-400" 
    },
    // 4. Definição de Campos e Argumentos (antes do :)
    { 
        name: "gql-field", 
        regex: /\b([a-z_][a-zA-Z0-9_]*)(?=\s*:|\s*\()/g, 
        class: "text-yellow-500 dark:text-orange-300" 
    },
    // 5. Strings (Description Blocks ou valores)
    { 
        name: "gql-string", 
        regex: new RegExp(`("""[\\s\\S]*?"""|${ESCAPED_DOUBLE})`, "g"), 
        class: "text-amber-600 dark:text-orange-400" 
    },
    // 6. Pontuação (Chaves, Parênteses, Colchetes e !)
    { 
        name: "gql-punct", 
        regex: /[{}()\[\]!:]/g, 
        class: "text-gray-400" 
    }
];

// ---------- Rust ----------
const RS_KEYWORD = "text-fuchsia-500 dark:text-purple-400";
const RS_VARIABLE = "text-sky-700 dark:text-sky-300";
const RS_CONSTANT = "text-cyan-600 dark:text-cyan-300";
const RS_TYPE = "text-teal-500 dark:text-teal-300";
const RS_BINDING_SKIP = new Set(["mut", "ref", "_"]);

const rsSpan = (cls: string, text: string) => `<span class="${cls}">${text}</span>`;

/**
 * Colore os nomes num padrão de ligação (`x`, `(k, v)`, `Some((k, v))`, `mut x`).
 * O texto já chega com HTML escapado, então entidades (`&amp;`) passam intactas.
 */
const rsBindings = (pattern: string) =>
    pattern.replace(/&[a-z]+;|[A-Za-z_][A-Za-z0-9_]*/g, (token) => {
        if (token.startsWith("&")) return token;
        if (RS_BINDING_SKIP.has(token)) return rsSpan(RS_KEYWORD, token);
        if (/^[A-Z][A-Z0-9_]+$/.test(token)) return rsSpan(RS_CONSTANT, token);
        if (/^[A-Z]/.test(token)) return rsSpan(RS_TYPE, token);
        return rsSpan(RS_VARIABLE, token);
    });

/** Regras do Rust que precisam rodar antes das palavras-chave genéricas. */
const rustDeclarationPatterns = [
    // const NOME / static NOME / static mut NOME (não confunde com `const fn`)
    {
        name: "rs-const",
        regex: /\b(const|static)(\s+)(mut\s+)?(?!fn\b|unsafe\b|async\b)([A-Za-z_][A-Za-z0-9_]*)/g,
        formatter: (_m: string, kw: string, ws: string, mut?: string, name?: string) =>
            `${rsSpan(RS_KEYWORD, kw)}${ws}${mut ? rsSpan(RS_KEYWORD, mut.trimEnd()) + mut.slice(mut.trimEnd().length) : ""}${rsSpan(RS_CONSTANT, name ?? "")}`,
    },
    // for x in / for (i, item) in
    {
        name: "rs-for",
        regex: /\b(for)(\s+)(.+?)(\s+)(in)\b/g,
        formatter: (_m: string, kw: string, ws: string, binding?: string, ws2?: string, inKw?: string) =>
            `${rsSpan(RS_KEYWORD, kw)}${ws}${rsBindings(binding ?? "")}${ws2 ?? ""}${rsSpan(RS_KEYWORD, inKw ?? "in")}`,
    },
    // let x / let mut x / let (a, b) / let Some(x) — até o `=`, `:` ou fim da linha
    {
        name: "rs-let",
        regex: /\b(let)(\s+)([^=:;]+?)(?=\s*(?:=|:|;|$))/g,
        formatter: (_m: string, kw: string, ws: string, binding?: string) =>
            `${rsSpan(RS_KEYWORD, kw)}${ws}${rsBindings(binding ?? "")}`,
    },
];

/** Regras do Rust que rodam depois das genéricas (o que sobrou sem cor). */
const rustTailPatterns = [
    // Macros: println!, panic!, vec![...]
    { name: "rs-macro", regex: /\b([a-z_][A-Za-z0-9_]*!)(?=\s*[(\[{])/g, class: "text-yellow-500 dark:text-yellow-200" },
    // Uso de constantes: AMBIENTES.contains(...)
    { name: "rs-constant", regex: /\b([A-Z][A-Z0-9_]+)\b/g, class: RS_CONSTANT },
];

// ---------- Angular (templates .html) ----------
const STRING_CLASS = "text-amber-600 dark:text-orange-400";
const NG_PIPE_OPERATOR = "text-pink-600 dark:text-pink-400 font-bold";
const NG_PIPE_NAME = "text-pink-500 dark:text-pink-300";

/** `| translate`, `| date:'dd/MM/yyyy'`, `|async` — ignora o `||` lógico. */
const ANGULAR_PIPE_REGEX = /(?<!\|)(\|)(?!\|)(\s*)([A-Za-z_$][\w$]*)(\s*:)?/g;

const angularPipe = (_m: string, bar: string, ws: string, name: string, colon?: string) =>
    `<span class="${NG_PIPE_OPERATOR}">${bar}</span>${ws}<span class="${NG_PIPE_NAME}">${name}</span>` +
    (colon ? `<span class="${NG_PIPE_OPERATOR}">${colon}</span>` : "");

// ---------- Ruby ----------
const RB_KEYWORD = "text-fuchsia-500 dark:text-purple-400";
const RB_COMMENT = "text-green-600 dark:text-green-500 italic";
const RB_SYMBOL = "text-indigo-500 dark:text-indigo-300";
const RB_VARIABLE = "text-cyan-600 dark:text-cyan-300";
const RB_PARAM = "text-sky-700 dark:text-sky-300";
const RB_TYPE = "text-teal-500 dark:text-teal-300";
const RB_CONSTANT = "text-yellow-600 dark:text-yellow-200/80";
const RB_METHOD = "text-yellow-500 dark:text-yellow-200";
const RB_NUMBER = "text-orange-500";
const RB_PUNCT = "text-gray-400";

const rbSpan = (cls: string, text: string) => `<span class="${cls}">${text}</span>`;

/** Arquivos Ruby sem extensão `.rb`. */
const RUBY_EXTENSIONS = ["rb", "rbx", "rake", "gemspec", "ru", "jbuilder", "podspec", "thor"];
const RUBY_FILE_NAMES = ["gemfile", "rakefile", "guardfile", "podfile", "fastfile", "appfile", "brewfile", "vagrantfile", "capfile", "berksfile", "dangerfile"];

const RB_KEYWORDS = [
    "alias", "and", "begin", "break", "case", "class", "def", "do", "else", "elsif", "end", "ensure", "for", "if", "in",
    "module", "next", "not", "or", "redo", "rescue", "retry", "return", "self", "super", "then", "undef", "unless",
    "until", "when", "while", "yield", "__FILE__", "__LINE__", "__dir__", "__method__",
    "require", "require_relative", "include", "extend", "prepend", "using", "attr_accessor", "attr_reader", "attr_writer",
    "private", "protected", "public", "module_function", "raise", "lambda", "proc", "loop", "catch", "throw",
];

/** `"Olá #{user.name}"`: a interpolação fica com a cor do código, não da string. */
const rbInterpolate = (text: string) =>
    text.replace(/(#\{)(.*?)(\})/g, (_m, open: string, code: string, close: string) =>
        `${rbSpan("text-blue-500 dark:text-sky-400 font-bold", open)}<span class="text-gray-900 dark:text-gray-100">${code}</span>${rbSpan("text-blue-500 dark:text-sky-400 font-bold", close)}`);

const rubyPatterns = [
    hunkHeaderPattern,
    // Bloco de comentário (=begin ... =end): sem estado entre linhas, colore os marcadores.
    { name: "rb-block-comment", regex: /^(=begin\b.*|=end\b.*)/g, class: RB_COMMENT },
    // Strings, literais %w[] / %i[] e comentários na MESMA regra: quem começa primeiro ganha.
    // Assim `# don't` não vira string e `"#1"` não vira comentário.
    {
        name: "rb-string-or-comment",
        regex: /("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?|%[qQwWiI]?(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\}))|(#.*)/g,
        formatter: (match: string, literal?: string) => {
            if (!literal) return rbSpan(RB_COMMENT, match);
            const interpolates = /^["`]|^%[QWI]?[\[({]/.test(literal);
            return rbSpan(STRING_CLASS, interpolates ? rbInterpolate(literal) : literal);
        },
    },
    // Heredoc: <<~SQL, <<-EOS, <<"TEXT" (o texto já chega escapado)
    { name: "rb-heredoc", regex: /(&lt;&lt;[~-]?)(["']?)([A-Z_][A-Z0-9_]*)\2/g, class: STRING_CLASS },
    // def nome / def self.nome / def valido?
    {
        name: "rb-def",
        regex: /\b(def)(\s+)(self\.)?([A-Za-z_]\w*[?!=]?)/g,
        formatter: (_m: string, kw: string, ws: string, self?: string, name?: string) =>
            `${rbSpan(RB_KEYWORD, kw)}${ws}${self ? `${rbSpan(RB_KEYWORD, "self")}${rbSpan(RB_PUNCT, ".")}` : ""}${rbSpan(RB_METHOD, name ?? "")}`,
    },
    // class Nome < Base / module Nome::Sub
    {
        name: "rb-class",
        regex: /\b(class|module)(\s+)([A-Z][\w]*(?:::[A-Z]\w*)*)/g,
        formatter: (_m: string, kw: string, ws: string, name: string) => `${rbSpan(RB_KEYWORD, kw)}${ws}${rbSpan(RB_TYPE, name)}`,
    },
    // Parâmetros de bloco: do |item, index| / { |x| ... }
    {
        name: "rb-block-params",
        regex: /(\bdo\s*|\{\s*)(\|)([^|]*)(\|)/g,
        formatter: (_m: string, opener: string, open: string, params: string, close: string) => {
            const head = opener.trimEnd();
            const gap = opener.slice(head.length);
            const headHtml = head === "do" ? rbSpan(RB_KEYWORD, head) : rbSpan("text-yellow-600 dark:text-yellow-400", head);
            const paramsHtml = params.replace(/[A-Za-z_]\w*/g, (name) => rbSpan(RB_PARAM, name));
            return `${headHtml}${gap}${rbSpan(RB_PUNCT, open)}${paramsHtml}${rbSpan(RB_PUNCT, close)}`;
        },
    },
    // Chamada de método após ponto: user.save!, items&.first, self.valid?
    {
        name: "rb-method-call",
        regex: /(&amp;\.|\.)([a-z_]\w*[?!]?)/g,
        formatter: (_m: string, dot: string, name: string) => `${rbSpan(RB_PUNCT, dot)}${rbSpan(RB_METHOD, name)}`,
    },
    // Chave de hash / argumento nomeado: { nome: "x" }, validates :x, presence: true
    {
        name: "rb-hash-key",
        regex: /\b([a-z_]\w*[?!]?)(:)(?!:)(?=\s|$)/g,
        formatter: (_m: string, key: string, colon: string) => `${rbSpan(RB_SYMBOL, key)}${rbSpan(RB_PUNCT, colon)}`,
    },
    // Símbolos: :nome, :valido?, :"..." (a string já foi colorida antes)
    { name: "rb-symbol", regex: /(?<![:\w]):[A-Za-z_]\w*[?!=]?/g, class: RB_SYMBOL },
    // Variáveis de instância, de classe e globais: @x, @@x, $x
    { name: "rb-variable", regex: /@@?[A-Za-z_]\w*|\$[A-Za-z_]\w*|\$[0-9!@&~]/g, class: RB_VARIABLE },
    // Operadores relevantes: ::, =>, ->, &.
    { name: "rb-operator", regex: /::|=&gt;|-&gt;/g, class: RB_PUNCT },
    // Palavras-chave (não pega `obj.class` nem `:end`)
    {
        name: "rb-keyword",
        regex: new RegExp(`(?<![.:@$\\w])(?:${RB_KEYWORDS.join("|")})\\b|\\b(?:defined|block_given)\\?`, "g"),
        class: RB_KEYWORD,
    },
    { name: "rb-bool", regex: /\b(true|false|nil)\b/g, class: "text-orange-500" },
    // CONSTANTES antes de Classes
    { name: "rb-constant", regex: /\b[A-Z][A-Z0-9_]+\b/g, class: RB_CONSTANT },
    { name: "rb-type", regex: /\b[A-Z]\w*/g, class: RB_TYPE },
    { name: "rb-number", regex: /\b\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?\b/gi, class: RB_NUMBER },
    // Chamadas com parênteses: puts(x), valid?(y)
    { name: "rb-func", regex: /\b([a-z_]\w*[?!]?)(?=\()/g, class: RB_METHOD },
    { name: "rb-curly", regex: /[{}]/g, class: "text-yellow-600 dark:text-yellow-400" },
];

const ROBOT_EXTENSIONS = ["robot", "resource"];

const RF_SECTION = "text-blue-500 dark:text-blue-400 font-bold";
const RF_SETTING = "text-fuchsia-500 dark:text-purple-400";
const RF_CONTROL = "text-fuchsia-500 dark:text-purple-400 font-semibold";
const RF_BDD = "text-orange-500 dark:text-orange-400 font-semibold";
const RF_DEFINITION = "text-yellow-600 dark:text-yellow-200 font-semibold";
const RF_KEYWORD = "text-yellow-500 dark:text-yellow-200";
const RF_LIBRARY = "text-teal-500 dark:text-teal-300";
const RF_VARIABLE = "text-cyan-600 dark:text-cyan-300";
const RF_NAMED_ARG = "text-sky-700 dark:text-sky-300";
const RF_COMMENT = "text-green-600 dark:text-green-500 italic";
const RF_PUNCT = "text-gray-400";

const rfSpan = (cls: string, text: string) => text ? `<span class="${cls}">${text}</span>` : "";

const RF_SECTION_REGEX = /^\*+\s*(?:settings?|variables?|test cases?|tasks?|keywords?|comments?)\s*\**\s*$/i;
const RF_SETTINGS = [
    "library", "resource", "variables", "documentation", "metadata", "name", "suite setup", "suite teardown",
    "test setup", "test teardown", "test template", "test timeout", "test tags", "keyword tags", "force tags",
    "default tags", "task setup", "task teardown", "task template", "task timeout", "task tags",
];
const RF_IMPORT_SETTINGS = ["library", "resource", "variables"];
const RF_KEYWORD_SETTINGS = ["suite setup", "suite teardown", "test setup", "test teardown", "test template", "task setup", "task teardown", "task template"];
const RF_BRACKET_KEYWORD_SETTINGS = ["[setup]", "[teardown]", "[template]"];
const RF_CONTROL_WORDS = ["IF", "ELSE IF", "ELSE", "END", "FOR", "WHILE", "TRY", "EXCEPT", "FINALLY", "RETURN", "BREAK", "CONTINUE", "VAR", "GROUP"];
const RF_LOOP_WORDS = ["IN", "IN RANGE", "IN ENUMERATE", "IN ZIP", "AS", "TYPE", "AND"];
const RF_BDD_REGEX = /^(given|when|then|and|but)(\s+)/i;

const RF_VARIABLE_SOURCE = String.raw`(?:[$@%]|&amp;)\{[^}]*\}`;
const RF_VARIABLE_ONLY = new RegExp(`^${RF_VARIABLE_SOURCE}(?:\\[[^\\]]*\\])*\\s*=?$`);
const RF_VARIABLE_INLINE = new RegExp(RF_VARIABLE_SOURCE, "g");
const RF_EXPRESSION_VARIABLE = new RegExp(`${RF_VARIABLE_SOURCE}|\\$[A-Za-z_]\\w*`, "g");

/** Colore `${var}`, `@{list}`, `&{dict}` e `%{ENV}` dentro de um texto; o resto usa `baseClass`. */
function rfWithVariables(text: string, baseClass = "", regex: RegExp = RF_VARIABLE_INLINE): string {
    let result = "";
    let last = 0;
    text.replace(regex, (match: string, ...rest: any[]) => {
        const offset = rest[rest.length - 2] as number;
        result += baseClass ? rfSpan(baseClass, text.slice(last, offset)) : text.slice(last, offset);
        result += rfSpan(RF_VARIABLE, match);
        last = offset + match.length;
        return match;
    });
    result += baseClass ? rfSpan(baseClass, text.slice(last)) : text.slice(last);
    return result;
}

/** Argumento `nome=valor` (argumento nomeado) com o nome destacado. */
function rfArgument(cell: string, regex: RegExp = RF_VARIABLE_INLINE): string {
    const named = cell.match(/^([A-Za-z_][\w ]*?)(=)([\s\S]*)$/);
    if (named) return `${rfSpan(RF_NAMED_ARG, named[1])}${rfSpan(RF_PUNCT, named[2])}${rfWithVariables(named[3], "", regex)}`;
    return rfWithVariables(cell, "", regex);
}

/** Chamada de keyword: `Given Open Browser`, ou `Nome com ${var} embutida`. */
function rfKeywordCell(cell: string): string {
    const bdd = cell.match(RF_BDD_REGEX);
    if (bdd) return `${rfSpan(RF_BDD, bdd[1])}${bdd[2]}${rfWithVariables(cell.slice(bdd[0].length), RF_KEYWORD)}`;
    return rfWithVariables(cell, RF_KEYWORD);
}

function rfLine(line: string): string {
    if (!line.trim()) return line;
    if (RF_SECTION_REGEX.test(line)) return rfSpan(RF_SECTION, line);

    const indent = (line.match(/^\s*/) || [""])[0];
    // Células e separadores (2+ espaços ou TAB) alternados; o separador é preservado.
    const tokens = line.slice(indent.length).split(/(\s{2,}|\t)/);
    const isSeparator = (index: number) => index % 2 === 1;

    let out = indent;
    let cellNumber = 0;          // posição entre as células de conteúdo
    let commentFrom = -1;
    let role: "definition" | "setting" | "import" | "keywordArg" | "call" | "assignment" | "control" | "plain" = "plain";
    let expression = false;

    const first = tokens[0] ?? "";
    const firstLower = first.toLowerCase();
    const atColumnZero = indent.length === 0;

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (isSeparator(i)) { out += token; continue; }
        if (!token) continue;

        if (token.startsWith("#")) { commentFrom = i; break; }

        const lower = token.toLowerCase();
        let html: string;

        if (cellNumber === 0) {
            if (atColumnZero && RF_VARIABLE_ONLY.test(token)) {
                role = "assignment";
                html = rfWithVariables(token);
            } else if (atColumnZero && RF_SETTINGS.includes(lower)) {
                role = RF_IMPORT_SETTINGS.includes(lower) ? "import" : RF_KEYWORD_SETTINGS.includes(lower) ? "keywordArg" : "plain";
                html = rfSpan(RF_SETTING, token);
            } else if (atColumnZero) {
                role = "definition";
                html = rfWithVariables(token, RF_DEFINITION);
            } else if (/^\[[^\]]+\]$/.test(token)) {
                role = RF_BRACKET_KEYWORD_SETTINGS.includes(lower) ? "keywordArg" : "plain";
                html = rfSpan(RF_SETTING, token);
            } else if (token === "...") {
                role = "plain";
                html = rfSpan(RF_PUNCT, token);
            } else if (RF_CONTROL_WORDS.includes(token)) {
                role = "control";
                expression = token === "IF" || token === "ELSE IF" || token === "WHILE";
                html = rfSpan(RF_CONTROL, token);
            } else if (RF_VARIABLE_ONLY.test(token)) {
                role = "assignment";
                html = rfWithVariables(token);
            } else {
                role = "call";
                html = rfKeywordCell(token);
            }
        } else if (role === "assignment" && RF_VARIABLE_ONLY.test(token)) {
            html = rfWithVariables(token);
            cellNumber++;
            out += html;
            continue;
        } else if (role === "assignment") {
            // `${resultado}=    Nome Da Keyword    arg`
            role = atColumnZero ? "plain" : "call";
            html = role === "call" ? rfKeywordCell(token) : rfArgument(token);
            if (role === "call") { cellNumber++; out += html; continue; }
        } else if (role === "import" && cellNumber === 1) {
            html = rfSpan(RF_LIBRARY, token);
        } else if (role === "keywordArg" && cellNumber === 1) {
            html = rfKeywordCell(token);
        } else if (role === "control" && RF_LOOP_WORDS.includes(token)) {
            html = rfSpan(RF_CONTROL, token);
        } else if (role === "definition") {
            html = rfArgument(token);
        } else {
            html = rfArgument(token, expression ? RF_EXPRESSION_VARIABLE : RF_VARIABLE_INLINE);
        }

        out += html;
        cellNumber++;
    }

    if (commentFrom >= 0) out += rfSpan(RF_COMMENT, tokens.slice(commentFrom).join(""));
    return out;
}

const robotPatterns = [
    hunkHeaderPattern,
    { name: "robot-line", regex: /^.+$/g, formatter: (match: string) => rfLine(match) },
];

function getPattern(fileName: string, dynamicKeywordRegex: RegExp) {
    let ext = getExtension(fileName)
    const baseName = (fileName.split(/[\\/]/).pop() || "").toLowerCase();
    if (RUBY_EXTENSIONS.includes(ext) || RUBY_FILE_NAMES.includes(baseName)) return rubyPatterns;
    if (ROBOT_EXTENSIONS.includes(ext)) return robotPatterns;
    if (ext == 'md') return mdPatterns;
    if (ext == 'json') return jsonPatterns;
    if (ext === 'yml' || ext === 'yaml') return ymlPatterns;
    if (['gitignore', 'dockerignore', 'npmignore'].includes(ext)) {
        return gitignorePatterns;
    }
    if (fileName.toLowerCase() === 'makefile' || ext === 'mk') {
        return makefilePatterns;
    }
    if (['graphql', 'graphqls', 'gql'].includes(ext)) {
        return graphqlPatterns;
    }
    if (['css', 'scss', 'less'].includes(ext)) return stylePatterns;

    let pattern = [
        // Hunk Header (Prioridade Máxima)
        hunkHeaderPattern,
        // Comentários HTML/XML <!-- --> (o texto já chega escapado: &lt;!-- --&gt;)
        {
            name: "html-comment",
            regex: /&lt;!--[\s\S]*?(?:--&gt;|$)/g,
            class: "text-green-600 dark:text-green-500 italic"
        },
        // Comentários
        { 
            name: "comment", 
            regex: /(?<!:)(\/\/.*)|\/\*[\s\S]*?\*\//g, 
            class: "text-green-600 dark:text-green-500 italic" 
        },
        // Strings
        { 
            name: "string-normal", 
            regex: stringRegexFor(ext), 
            class: "text-amber-600 dark:text-orange-400" 
        },
        { 
            name: "template-literal", 
            regex: new RegExp(`(${ESCAPED_BACKTICK})`, "g"), 
            formatter: (match: string) => {
                if (!match.includes('${')) {
                    return `<span class="text-amber-600 dark:text-orange-400">${match}</span>`;
                }

                const highlightedTemplate = match.replace(/(\$\{)(.*?)(\})/g, (_m, p1, p2, p3) => {
                    return `<span class="text-blue-500 dark:text-sky-400 font-bold">${p1}</span><span class="text-gray-900 dark:text-gray-100">${p2}</span><span class="text-blue-500 dark:text-sky-400 font-bold">${p3}</span>`;
                });

                return `<span class="text-amber-600 dark:text-orange-400">${highlightedTemplate}</span>`;
            }
        },
        // Keywords Dinâmicas (da linguagem)
        { name: "keyword", regex: dynamicKeywordRegex, class: "text-fuchsia-500 dark:text-purple-400" },
        // Booleans e Null
        { name: "bool", regex: /\b(true|false|null|undefined)\b/g, class: "text-orange-500" },
        // Funções
        { name: "func", regex: /\b(\w+)(?=\s*\()/g, class: "text-yellow-500 dark:text-yellow-200" },
        // Type Annotations (ex: props: UserProfile)
        { 
            name: "type-def", 
            regex: /(:)\s*([A-Z][a-zA-Z0-9_]*|string|number|boolean|any|void)/g, 
            formatter: (_m: string, p1: string, p2: string) => `<span class="text-gray-400">${p1}</span> <span class="text-teal-500 dark:text-teal-300">${p2}</span>`
        },
        // Componentes (Maiúscula)
        { 
            name: "component", 
            regex: /(&lt;\/?)([A-Z][a-zA-Z0-9_]*)/g, 
            formatter: (_m: string, p1: string, p2: string) => `<span class="text-gray-500">${p1}</span><span class="text-teal-500 dark:text-teal-300">${p2}</span>`
        },
        // Tags Nativas (Minúscula)
        { 
            name: "tag", 
            regex: /(&lt;\/?)([a-z][a-z0-9-]*)/g, 
            formatter: (_m: string, p1: string, p2: string) => `<span class="text-gray-500">${p1}</span><span class="text-blue-500 dark:text-sky-400">${p2}</span>`
        },
        // Atributos
        { name: "attr", regex: /\b([a-zA-Z0-9-]+)(?=\s*=)/gi, class: "text-purple-500 dark:text-purple-400" },
        // Fechamento de Tag e Chaves
        { name: "tag-end", regex: /(\/?&gt;)/g, class: "text-gray-500" },
        { name: "curly", regex: /[{}]/g, class: "text-yellow-600 dark:text-yellow-400" }
    ];

    if (ext == 'rs') {
        // Declarações antes das palavras-chave genéricas (que separariam o `let` do nome)
        // e antes da regra de atributo HTML (`nome=`), que coloria só o `let x =`.
        const keywordIndex = pattern.findIndex(item => item.name === "keyword");
        pattern.splice(keywordIndex, 0, ...rustDeclarationPatterns);
        pattern = pattern.filter(item => item.name !== "attr");
        pattern.push(...rustTailPatterns);
    }
    if (ext == 'html' || ext == 'htm') {
        // Strings: aspas casadas (a regra genérica mistura " e ' e corta `"x | date:'dd/MM'"`).
        // Dentro de valores de atributo ([x]="v | async") os pipes também são coloridos.
        const stringIndex = pattern.findIndex(item => item.name === "string-normal");
        pattern.splice(stringIndex, 1, {
            name: "html-string",
            regex: /("[^"]*"|'[^']*')/g,
            formatter: (match: string) =>
                `<span class="${STRING_CLASS}">${match.replace(/'[^']*'/g, (inner, offset) =>
                    offset === 0 ? inner : `<span class="${STRING_CLASS}">${inner}</span>`)
                    .replace(ANGULAR_PIPE_REGEX, angularPipe)}</span>`,
        } as any);

        // Pipes e control flow precisam vir antes das keywords (`async` é pipe, não keyword).
        const keywordIndex = pattern.findIndex(item => item.name === "keyword");
        pattern.splice(keywordIndex, 0,
            { name: "ng-pipe", regex: ANGULAR_PIPE_REGEX, formatter: angularPipe } as any,
            {
                name: "ng-control-flow",
                regex: /(@)(if|else if|else|switch|case|default|for|empty|defer|placeholder|loading|error|let)\b/g,
                class: "text-fuchsia-500 dark:text-purple-400",
            },
        );
    }
    if (ext == 'php') {
        pattern.push({ 
            name: "php-var", 
            regex: /(\$[a-zA-Z_\x7f-\xff][a-zA-Z0-9_\x7f-\xff]*)/g, 
            class: "text-teal-500 dark:text-teal-300" 
        });
    }
    if (ext == 'php') {
        pattern.push({ 
            name: "constant", 
            regex: /\b([A-Z][A-Z0-9_]+)\b/g, 
            class: "text-yellow-600 dark:text-yellow-200/80" 
        });
        pattern.push({ 
            name: "operator", 
            regex: /(->|::|\.|=>)/g, 
            class: "text-gray-400" 
        });
    }
    if (ext == 'asp') {
        pattern.push({ 
            name: "asp-tag", 
            regex: /(&lt;%|%&gt;)/g, 
            class: "text-yellow-600 dark:text-yellow-400 font-bold" 
        });
        pattern.push({ 
            name: "asp-comment", 
            regex: /(?<!["']|^[\s]*")('.*)/g, 
            class: "text-gray-500 italic" 
        });
    }
    if (ext == 'py') {
        pattern.push({ 
            name: "yml-comment", 
            regex: /(#.*)/g, 
            class: "text-green-500 italic" 
        });
    }
    if (ext == 'gd') {
        pattern.push({ 
            name: "godot-node", 
            regex: /(\$[a-zA-Z0-9_/]+|preload|load)(?=\s*\()/g, 
            class: "text-indigo-400 dark:text-indigo-300" 
        });
        pattern.push({ 
            name: "godot-annotation", 
            regex: /(@[a-zA-Z_]+)/g, 
            class: "text-teal-500/80" 
        });










    }

    return pattern;
}

const patternCache = new Map<string, any[]>();

export function highlightCode(line: string, fileName: string): string {
    if (!line) return "";

    let extension = getExtension(fileName);
    if (extension == 'tsx') extension = 'ts';
    if (extension == 'jsx') extension = 'js';

    // 1 e 3. Padrões da linguagem: montados uma vez por tipo de arquivo e
    //       reaproveitados (antes eram recriados a cada linha).
    const cacheKey = `${getExtension(fileName)}|${extension}|${fileName.toLowerCase() === 'makefile'}`;
    let patterns = patternCache.get(cacheKey);
    if (!patterns) {
        const langKeywords = keywordMap[extension] || keywordMap['js'];
        const dynamicKeywordRegex = new RegExp(`\\b(${langKeywords.join('|')})\\b`, 'g');
        patterns = getPattern(fileName, dynamicKeywordRegex);
        patternCache.set(cacheKey, patterns);
    }

    // 2. Escapa HTML
    let escaped = line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    let parts = [{ text: escaped, highlighted: false }];

    patterns.forEach((pattern: any) => {
    let newParts: { text: string; highlighted: boolean }[] = [];
    parts.forEach(part => {
        if (part.highlighted) {
            newParts.push(part);
        } else {
            let lastIndex = 0;
            part.text.replace(pattern.regex, (match, ...args) => {
                const offset = args[args.length - 2] as number;
                if (offset > lastIndex) {
                    newParts.push({ text: part.text.slice(lastIndex, offset), highlighted: false });
                }

                const res = 'formatter' in pattern && pattern.formatter
                ? pattern.formatter(match, ...args.slice(0, -2)) 
                : `<span class="${'class' in pattern ? pattern.class : ''}">${match}</span>`;

                newParts.push({ text: res, highlighted: true });
                lastIndex = offset + match.length;
                return match;
            });

            if (lastIndex < part.text.length) {
                newParts.push({ text: part.text.slice(lastIndex), highlighted: false });
            }
        }
    });
    parts = newParts;
    });

    return parts.map(p => p.text).join("");
}
