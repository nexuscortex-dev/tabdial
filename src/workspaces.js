export const MAX_WORKSPACES = 10;

const THEMES = ['', 'light', 'dark'];
const LAYOUTS = ['', 'grid', 'board'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const validId = (id) => typeof id === 'string' && id.length <= 64;
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));

export function validSchedule(schedule) {
  if (!isObject(schedule) || !onlyKeys(schedule, ['days', 'start', 'end'])) return false;
  const { days, start, end } = schedule;
  return Array.isArray(days) && days.length <= 7
    && days.every((day, i) => Number.isInteger(day) && day >= 0 && day <= 6 && (i === 0 || day > days[i - 1]))
    && typeof start === 'string' && TIME.test(start)
    && typeof end === 'string' && TIME.test(end);
}

export function validWorkspace(workspace, validBackground) {
  if (!isObject(workspace) || typeof validBackground !== 'function' || !onlyKeys(workspace, ['id', 'name', 'groups', 'theme', 'background', 'layout', 'schedule'])) return false;
  if (!validId(workspace.id)) return false;
  if (typeof workspace.name !== 'string' || workspace.name.length < 1 || workspace.name.length > 40) return false;
  if (!Array.isArray(workspace.groups) || workspace.groups.length > 200 || !workspace.groups.every((id) => typeof id === 'string' && id.length <= 64)) return false;
  if (workspace.theme !== undefined && !THEMES.includes(workspace.theme)) return false;
  if (workspace.background !== undefined && (typeof workspace.background !== 'string' || !validBackground(workspace.background))) return false;
  if (workspace.layout !== undefined && !LAYOUTS.includes(workspace.layout)) return false;
  if (workspace.schedule !== undefined && workspace.schedule !== null && !validSchedule(workspace.schedule)) return false;
  return true;
}

export function validWorkspaces(list, validBackground) {
  return Array.isArray(list) && list.length <= MAX_WORKSPACES
    && list.every((workspace) => validWorkspace(workspace, validBackground))
    && new Set(list.map((workspace) => workspace.id)).size === list.length;
}

export function visibleGroups(state, workspaceId) {
  const list = state.settings?.workspaces;
  const workspace = Array.isArray(list) && list.length ? list.find((ws) => ws.id === workspaceId) : null;
  if (!workspace) return state.groups;
  const visible = state.groups.filter((group) => workspace.groups.includes(group.id));
  return visible.length ? visible : state.groups;
}

const minutes = (time) => {
  const [hours, mins] = time.split(':').map(Number);
  return hours * 60 + mins;
};

export function scheduledWorkspace(workspaces, now = new Date()) {
  if (!Array.isArray(workspaces)) return null;
  const mins = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;
  for (const workspace of workspaces) {
    const schedule = workspace?.schedule;
    if (!validSchedule(schedule)) continue;
    const start = minutes(schedule.start);
    const end = minutes(schedule.end);
    if (start <= end) {
      if (schedule.days.includes(today) && mins >= start && mins < end) return workspace;
    } else if ((schedule.days.includes(today) && mins >= start) || (schedule.days.includes(yesterday) && mins < end)) {
      return workspace;
    }
  }
  return null;
}

export function workspaceLookOverrides(workspace) {
  const overrides = {};
  for (const key of ['theme', 'background', 'layout']) {
    if (typeof workspace?.[key] === 'string' && workspace[key]) overrides[key] = workspace[key];
  }
  return overrides;
}

export function pruneWorkspaces(workspaces, groupIds) {
  const kept = new Set(groupIds);
  return (Array.isArray(workspaces) ? workspaces : []).map((workspace) => ({
    ...workspace,
    groups: (workspace.groups || []).filter((id) => kept.has(id)),
  }));
}
