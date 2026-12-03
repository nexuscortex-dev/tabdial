// Browser bookmark folders as Tabdial groups. Pure conversion logic: the chrome.bookmarks tree node goes in,
// the { name, dials } shape mergeImport() understands comes out. Only real web addresses become dials.
import { shortTitle } from './store.js';

export const validBookmarkUrl = (url) => {
  try {
    const parsed = new URL(String(url || ''));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const isFolder = (node) => node && !node.url && Array.isArray(node.children);
const cleanName = (title, fallback) => shortTitle(title) || String(title || '').trim() || fallback;

function countValid(node) {
  if (!node) return 0;
  if (node.url) return validBookmarkUrl(node.url) ? 1 : 0;
  return (node.children || []).reduce((sum, child) => sum + countValid(child), 0);
}

function convertFolder(node, fallbackName) {
  const dials = [];
  for (const child of node.children || []) {
    if (child.url) {
      if (validBookmarkUrl(child.url)) dials.push({ url: child.url, title: shortTitle(child.title), image: '' });
      continue;
    }
    if (!isFolder(child)) continue; // separators and anything else the browser may add
    const folder = convertFolder(child, fallbackName);
    if (folder) dials.push({ name: folder.name, dials: folder.dials });
  }
  if (!dials.length) return null;
  return { name: cleanName(node.title, fallbackName), dials };
}

// One bookmark folder as one group. A folder that ends up without a valid web address returns null, so the caller
// can say there was nothing to import instead of making an empty group.
export function bookmarkFolderToGroup(folderNode, fallbackName) {
  if (!isFolder(folderNode)) return null;
  return convertFolder(folderNode, fallbackName);
}

const bookmarksBar = (node) => node.folderType === 'bookmarks-bar' || node.id === '1' || node.id === 'toolbar_____';

// The folders a batch import can offer: the browser's top folders and the folders directly inside them, when they
// hold at least one valid web address anywhere below. `count` includes those deeper bookmarks because importing the
// folder imports them too.
export function listImportableBookmarkFolders(treeNodes) {
  const input = (Array.isArray(treeNodes) ? treeNodes : [treeNodes]).filter(Boolean);
  const roots = input.flatMap((node) => (isFolder(node) && !String(node.title || '').trim() ? node.children || [] : [node]));
  const list = [];
  const walk = (node, depth, parentId = null) => {
    if (!isFolder(node)) return;
    const count = countValid(node);
    if (count) {
      list.push({
        id: String(node.id || ''),
        title: cleanName(node.title, ''),
        count,
        depth,
        parentId,
        default: depth === 0 && bookmarksBar(node),
        node,
      });
    }
    if (depth === 0) for (const child of node.children || []) walk(child, depth + 1, String(node.id || ''));
  };
  for (const root of roots) walk(root, 0);
  return list;
}
