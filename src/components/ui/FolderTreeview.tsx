import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import FileIcon, { CLAUDE_FOLDER, claudeIcon } from "./FileIcon";
import alertIcon from '../../assets/alert.png';

type ChangeItem = {
  path: string;
  status: string;
};

export function FolderTreeView(props: { 
    items: ChangeItem[],
    selected: string[];
    staged: boolean;
    contextPath?: string | null;
    defaultOpen?: boolean;
    showStatus: boolean;
    selectMode?: "single" | "multi";
    onToggle: (path: string, selected: boolean, isFile: boolean) => void;
    onToggleMany?: (paths: string[], selected: boolean) => void;
    onContextMenu?: (e: MouseEvent, item: any) => void;
    onDbClick?: (items: string[]) => void;
    cutPaths?: string[];
    renamingPath?: string | null;
    onRename?: (path: string, newName: string) => void;
    onRenameCancel?: () => void;
 }) {
  const buildTree = (files: ChangeItem[]) => {
    const root: any = {};
    for (const f of files) {
      const parts = f.path.replace(/\\/g, "/").split("/").filter(Boolean);
      if (parts.length === 0) continue;
      let current = root;

      parts.forEach((part, idx) => {
        const isFile = idx === parts.length - 1;
        if (!current[part]) {
          current[part] = {
            __children: {},
            __isFile: isFile,
            __status: isFile ? f.status : undefined,
          };
        }
        current = isFile ? current : current[part].__children;
      });
    }
    return root;
  };

  const sortEntries = (entries: [string, any][]) => {
    return [...entries].sort(([nameA, nodeA], [nameB, nodeB]) => {
      // Se um é arquivo e o outro pasta, a pasta (isFile = false) vem primeiro
      if (nodeA.__isFile !== nodeB.__isFile) {
        return nodeA.__isFile ? 1 : -1;
      }
      // Se ambos são do mesmo tipo, ordena por nome
      return nameA.localeCompare(nameB);
    });
  };

  const tree = createMemo(() => buildTree(props.items));
  const sortedRoot = createMemo(() => sortEntries(Object.entries(tree())));

  return (
    <ul class="space-y-1">
      <For each={sortedRoot()}>
        {([name, child]: any) => (
            <TreeNode 
              node={child} name={name} path={name} 
              selected={props.selected} staged={props.staged} contextPath={props.contextPath}
              defaultOpen={props.defaultOpen}
              onToggle={props.onToggle} onToggleMany={props.onToggleMany} onContextMenu={props.onContextMenu}
              onDbClick={props.onDbClick}
              cutPaths={props.cutPaths} renamingPath={props.renamingPath}
              onRename={props.onRename} onRenameCancel={props.onRenameCancel}
              showStatus={props.showStatus}
              loopNumber={1}
              sortFn={sortEntries} selectMode={props.selectMode}
            />
        )}
      </For>
    </ul>
  );
}

function TreeNode(props: { 
    node: any; 
    name: string; 
    path: string; 
    staged: boolean
    contextPath?: string | null;
    selected: string[];
    defaultOpen?: boolean;
    showStatus: boolean;
    selectMode?: "single" | "multi";
    loopNumber: number;
    onToggle: (path: string, selected: boolean, isFile: boolean) => void;
    onToggleMany?: (paths: string[], selected: boolean) => void;
    onContextMenu?: (e: MouseEvent, item: any) => void;
    onDbClick?: (items: string[]) => void;
    cutPaths?: string[];
    renamingPath?: string | null;
    onRename?: (path: string, newName: string) => void;
    onRenameCancel?: () => void;
    sortFn: (entries: [string, any][]) => [string, any][];
  } ) {
  const [open, setOpen] = createSignal(props.defaultOpen ?? true);
  const isRenaming = () => !!props.renamingPath && props.renamingPath === props.path;
  const isCut = () => !!props.cutPaths?.some((cut) => props.path === cut || props.path.startsWith(cut + "/"));

  /** Campo de renomear: seleciona o nome sem a extensão (como no VS Code). */
  const RenameInput = () => {
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      if (value === null || value === props.name) props.onRenameCancel?.();
      else props.onRename?.(props.path, value);
    };
    return (
      <input
        ref={(el) => requestAnimationFrame(() => {
          el.focus();
          const dot = props.node.__isFile ? props.name.lastIndexOf(".") : -1;
          el.setSelectionRange(0, dot > 0 ? dot : props.name.length);
        })}
        value={props.name}
        spellcheck={false}
        class="ml-1 min-w-0 flex-1 rounded border border-blue-500 bg-white px-1 py-0 text-sm text-gray-900 outline-none ring-2 ring-blue-500/30 dark:bg-gray-900 dark:text-gray-100"
        onClick={(e) => e.stopPropagation()}
        onDblClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(e.currentTarget.value);
          else if (e.key === "Escape") finish(null);
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
    );
  };

  const toggle = () => {
    if (props.selectMode === "single") {
      const currentlySelected = props.selected.includes(props.path);
      props.onToggle(props.path, !currentlySelected, props.node.__isFile);
      return;
    }

    if (props.node.__isFile) {
      const currentlySelected = props.selected.includes(props.path);
      props.onToggle(props.path, !currentlySelected, true);
    } else {
      const allPaths = collectPaths(props.node, props.path);
      // Pasta com um único arquivo: seleciona o arquivo, para o diff aparecer ao lado.
      if (allPaths.length === 1) {
        const onlyPath = allPaths[0];
        props.onToggle(onlyPath, !props.selected.includes(onlyPath), true);
        return;
      }
      const allSelected = allPaths.every((p) => props.selected.includes(p));
      if (props.onToggleMany) {
        props.onToggleMany(allPaths, !allSelected);
      } else {
        allPaths.forEach((p) => props.onToggle(p, !allSelected, false));
      }
    }
  };

  const collectPaths = (node: any, base: string): string[] => {
    let paths: string[] = [];
    if (node.__isFile) paths.push(base);
    else {
      for (const [childName, childNode] of Object.entries(node.__children)) {
        paths = paths.concat(collectPaths(childNode, base + "/" + childName));
      }
    }
    return paths;
  };

  const getStatusStyle = (status: string) => {
    const letter = getStatusLetter(status);
    switch (letter) {
      case 'A': return 'bg-green-600'; // Added
      case 'M': return 'bg-yellow-400';  // Modified
      case 'D': return 'bg-red-600';   // Deleted
      case 'R': return 'bg-blue-600';  // Renamed
      case 'C': return 'bg-purple-600'; // Copied
      case 'U': return 'bg-orange-600'; // Unmerged
      case '?': return 'bg-gray-600';   // Untracked
      case '!': return 'bg-black';      // Ignored
      default: return 'bg-gray-600';    // Unknown
    }
  }

  const getStatusLetter = (status: string) => {
    return status.charAt(0).toUpperCase();
  }

  createEffect(() => {
    if (!props.node.__isFile) {
      const isChildSelected = props.selected.some(selectedPath => 
        selectedPath.startsWith(props.path + "/") || selectedPath === props.path
      );

      if (isChildSelected) {
        setOpen(true);
      }
    }
  });

  return (
    <li oncontextmenu={(e) => { 
      e.preventDefault();
      e.stopPropagation();
      props.onContextMenu && props.onContextMenu(e, props.node.__isFile
        ? { path: props.path, status: props.node.__status, staged: props.staged }
        : { path: props.path, isFolder: true, staged: props.staged, files: collectPaths(props.node, props.path) });
    }}>
      <div
        class="cursor-pointer select-none flex items-center" style={{ "padding-left": `${props.loopNumber * 1}rem` }}
        classList={{
          "text-blue-500 bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400": props.selected.includes(props.path),
          "context-target rounded": !!props.contextPath && props.contextPath === props.path,
          "opacity-50": isCut(),
        }}
        onClick={() => { if (!isRenaming()) toggle(); }} onDblClick={() => {
          if (isRenaming()) return;
          if (props.node.__isFile && props.onDbClick) {
            props.onDbClick([props.path]);
          }  else if (props.onDbClick) {
            const allPaths = collectPaths(props.node, props.path);
            props.onDbClick(allPaths);
          }
        }}
      >
        {props.node.__isFile ? (
          <span title={props.name} class="pl-4 text-sm truncate flex items-center">
            <Show when={props.showStatus && props.node.__status}>
              <span class={'px-1 rounded text-white mr-2 text-[12px] ' + getStatusStyle(props.node.__status || '')}>
                {getStatusLetter(props.node.__status)}
              </span>{" "}
            </Show>
              <FileIcon fileName={props.name} /> 
              <Show when={isRenaming()} fallback={<span class="ml-2">{props.name} {props.showStatus}</span>}>
                <RenameInput />
              </Show>
              <Show when={props.node.__status === "conflicted"}>
                <span title="Este arquivo possui conflitos de merge" class="text-red-500">
                  <img src={alertIcon} alt="Conflito" class="w-6 h-6 inline-block ml-2" />
                </span>
              </Show>
          </span>
        ) : (
          <>
            <span class="mr-1" onClick={(e) => {
              e.stopPropagation();
              setOpen(!open());
            }}>
              <i class="fa-solid" classList={{ 'fa-caret-down': open(), 'fa-caret-right': !open() }}></i>
            </span>
            <span title={props.name} class="flex min-w-0 items-center truncate">
              {props.name.toLowerCase() === CLAUDE_FOLDER
                ? <img src={claudeIcon} alt="" class="mr-0.5 inline h-4 w-4 align-[-2px]" />
                : <i class="fa text-yellow-600" classList={{ 'fa-folder-open': open(), 'fa-folder': !open() }}></i>}
              <Show when={isRenaming()} fallback={<>&nbsp;{props.name}</>}>
                <RenameInput />
              </Show>
            </span>
          </>
        )}
      </div>

      <Show when={open() && !props.node.__isFile}>
        <ul>
          <For each={props.sortFn(Object.entries(props.node.__children))}>
            {([name, child]: any) => (
              <TreeNode
                node={child}
                name={name}
                path={props.path + "/" + name}
                selected={props.selected}
                staged={props.staged}
                contextPath={props.contextPath}
                defaultOpen={props.defaultOpen}
                onToggle={props.onToggle}
                onToggleMany={props.onToggleMany}
                onContextMenu={props.onContextMenu}
                onDbClick={props.onDbClick}
                cutPaths={props.cutPaths}
                renamingPath={props.renamingPath}
                onRename={props.onRename}
                onRenameCancel={props.onRenameCancel}
                sortFn={props.sortFn}
                showStatus={props.showStatus}
                selectMode={props.selectMode}
                loopNumber={(props.loopNumber ?? 1) + 1}
              />
            )}
          </For>
        </ul>
      </Show>
    </li>
  );
}

