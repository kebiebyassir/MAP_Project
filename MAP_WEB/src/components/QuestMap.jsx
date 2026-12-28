import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './QuestMap.css';

function computeFallbackLayout(projects, { stepX, stepY, perRow, compact }) {

  return projects.map((p, index) => {
    const row = Math.floor(index / perRow);
    const rawCol = index % perRow;
    const col = compact ? 0 : (row % 2 === 0 ? rawCol : (perRow - 1 - rawCol));
    return {
      ...p,
      _row: row,
      _col: col,
      _x: col * stepX,
      _y: row * stepY,
    };
  });
}

function getNodeBounds(node, nodeWidth, nodeHeight) {
  const left = node._x;
  const top = node._y;
  const right = left + nodeWidth;
  const bottom = top + nodeHeight;

  return {
    left,
    top,
    right,
    bottom,
    centerX: left + nodeWidth / 2,
    centerY: top + nodeHeight / 2,
  };
}

function buildConnectorSegments(from, to, nodeWidth, nodeHeight) {
  const fromBounds = getNodeBounds(from, nodeWidth, nodeHeight);
  const toBounds = getNodeBounds(to, nodeWidth, nodeHeight);
  const deltaX = toBounds.centerX - fromBounds.centerX;
  const deltaY = toBounds.centerY - fromBounds.centerY;

  if (Math.abs(deltaX) >= Math.abs(deltaY)) {
    const leftToRight = deltaX >= 0;
    const y = fromBounds.centerY;

    return [{
      x1: leftToRight ? fromBounds.right : fromBounds.left,
      y1: y,
      x2: leftToRight ? toBounds.left : toBounds.right,
      y2: y,
    }];
  }

  const topToBottom = deltaY >= 0;

  return [{
    x1: fromBounds.centerX,
    y1: topToBottom ? fromBounds.bottom : fromBounds.top,
    x2: fromBounds.centerX,
    y2: topToBottom ? toBounds.top : toBounds.bottom,
  }];
}

const normalizeProjectId = (value) => String(value || '').trim().toUpperCase();
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

const toMillis = (value) => {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value?.toMillis) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const formatCooldown = (ms) => {
  const totalMinutes = Math.max(1, Math.ceil(ms / MIN_MS));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes || parts.length === 0) parts.push(`${minutes}m`);
  return parts.join(' ');
};

const NODE_VERTICAL_GAP = 56;
const NODE_VERTICAL_GAP_COMPACT = 72;
const TOOLTIP_GAP = 12;
const TOOLTIP_MARGIN = 12;


function getDotCenterOffset(width) {
  if (width <= 360) return { x: 16, y: 16 };
  if (width <= 480) return { x: 20, y: 20 };
  if (width <= 640) return { x: 24, y: 22 };
  if (width <= 768) return { x: 29, y: 27 };
  return { x: 44, y: 44 };
}

export default function QuestMap({
  projects,
  onSelect,
  validatedProjectIds = [],
  centerProjectId = '',
  centerTrigger = 0,
  defaultDestinyReward = 0
}) {
  const mapRef = useRef(null);
  const didCenterRef = useRef(false);
  const lastPointerTypeRef = useRef('mouse');
  const [previewId, setPreviewId] = useState('');
  const previewAnchorRef = useRef(null);
  const tooltipRef = useRef(null);
  const [tooltipLayout, setTooltipLayout] = useState({
    left: 0,
    top: 0,
    placement: 'bottom',
    ready: false,
  });
  const [now, setNow] = useState(() => Date.now());
  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window === 'undefined' ? 1280 : window.innerWidth || 1280
  ));
  const [viewportHeight, setViewportHeight] = useState(() => (
    typeof window === 'undefined' ? 800 : window.innerHeight || 800
  ));
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const updateViewportWidth = () => setViewportWidth(window.innerWidth || 1280);
    const updateViewportHeight = () => setViewportHeight(window.innerHeight || 800);
    updateViewportWidth();
    updateViewportHeight();
    window.addEventListener('resize', updateViewportWidth);
    window.addEventListener('resize', updateViewportHeight);
    return () => {
      window.removeEventListener('resize', updateViewportWidth);
      window.removeEventListener('resize', updateViewportHeight);
    };
  }, []);

  const isCompactLayout = viewportWidth <= 768;
  const pad = isCompactLayout
    ? viewportWidth <= 360
      ? 10
      : viewportWidth <= 480
        ? 16
        : viewportWidth <= 640
          ? 24
          : 32
    : Math.min(200, Math.max(160, Math.round(viewportWidth * 0.14)));
  const nodeWidth = isCompactLayout
    ? viewportWidth <= 360
      ? viewportWidth - 20
      : viewportWidth <= 480
        ? viewportWidth - 28
        : viewportWidth <= 640
          ? Math.min(180, viewportWidth - 48)
          : Math.min(190, viewportWidth - 64)
    : 240;
  const nodeHeight = isCompactLayout ? 112 : 80;
  const horizontalGap = isCompactLayout
    ? 0
    : Math.min(32, Math.max(24, Math.round(viewportWidth * 0.02)));
  const verticalGap = isCompactLayout
    ? NODE_VERTICAL_GAP_COMPACT
    : NODE_VERTICAL_GAP;
  const stepX = isCompactLayout ? 0 : nodeWidth + horizontalGap;
  const stepY = nodeHeight + verticalGap;
  const perRow = isCompactLayout ? 1 : 4;
  const validatedSet = useMemo(() => {
    const ids = Array.isArray(validatedProjectIds) ? validatedProjectIds : Array.from(validatedProjectIds || []);
    return new Set(ids.map((id) => normalizeProjectId(id)).filter(Boolean));
  }, [validatedProjectIds]);
  const ordered = [...projects].sort((a, b) => {
    const ao = Number(a.order) || 0;
    const bo = Number(b.order) || 0;
    if (ao !== bo) return ao - bo;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const baseLayout = computeFallbackLayout(ordered, {
    stepX,
    stepY,
    perRow,
    compact: isCompactLayout,
  });
  const minX = baseLayout.reduce((m, p) => Math.min(m, p._x || 0), 0);
  const minY = baseLayout.reduce((m, p) => Math.min(m, p._y || 0), 0);
  const maxX = baseLayout.reduce((m, p) => Math.max(m, p._x || 0), 0);
  const maxY = baseLayout.reduce((m, p) => Math.max(m, p._y || 0), 0);

  const contentWidth = maxX - minX + nodeWidth;
  const contentHeight = maxY - minY + nodeHeight;

  const width = Math.max(isCompactLayout ? viewportWidth : Math.round(viewportWidth * 0.92), contentWidth + pad * 2);
  const height = Math.max(isCompactLayout ? 640 : Math.round(viewportHeight * 0.88), contentHeight + pad * 2);

  const extraX = Math.max(0, width - (contentWidth + pad * 2));
  const extraY = Math.max(0, height - (contentHeight + pad * 2));
  const offsetX = pad + extraX / 2 - minX;
  const offsetY = pad + extraY / 2 - minY;

  const withLayout = baseLayout.map((p) => ({
    ...p,
    _x: (p._x || 0) + offsetX,
    _y: (p._y || 0) + offsetY,
  }));

  const dotOffset = getDotCenterOffset(viewportWidth);
  const nodes = withLayout.map((p) => ({
    ...p,
    cx: (p._x || 0) + dotOffset.x,
    cy: (p._y || 0) + dotOffset.y,
  }));

  const byId = new Map(nodes.map((n) => [normalizeProjectId(n.id), n]));
  const normalizedCenterId = normalizeProjectId(centerProjectId);
  const centerNode = normalizedCenterId ? byId.get(normalizedCenterId) : null;

  const edges = [];
  for (let i = 1; i < nodes.length; i += 1) {
    edges.push({ from: nodes[i - 1], to: nodes[i] });
  }

  const ghost = [];
  if (!isCompactLayout) {
    const occupied = new Set(nodes.map((n) => `${Math.round(n._x / Math.max(stepX || 1, 1))}:${Math.round(n._y / stepY)}`));
    const cols = Math.max(6, Math.floor(width / Math.max(stepX, 1)));
    const rows = Math.max(4, Math.floor(height / stepY));
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const key = `${c}:${r}`;
        if (occupied.has(key)) continue;
        if ((c + r) % 3 !== 0) continue;
        ghost.push({ x: c * stepX + pad, y: r * stepY + pad });
        if (ghost.length >= 28) break;
      }
      if (ghost.length >= 28) break;
    }
  }

  useEffect(() => {
    if (didCenterRef.current) return;
    const el = mapRef.current;
    if (!el) return;
    didCenterRef.current = true;
    requestAnimationFrame(() => {
      const leftEdge = minX + offsetX;
      const rightEdge = maxX + offsetX + nodeWidth;
      const topEdge = minY + offsetY;
      const bottomEdge = maxY + offsetY + nodeHeight;
      const centerX = (leftEdge + rightEdge) / 2;
      const centerY = (topEdge + bottomEdge) / 2;
      const targetLeft = Math.max(0, Math.min(centerX - el.clientWidth / 2, el.scrollWidth - el.clientWidth));
      const targetTop = Math.max(0, Math.min(centerY - el.clientHeight / 2, el.scrollHeight - el.clientHeight));
      el.scrollTo({ left: targetLeft, top: targetTop });
    });
  }, [width, height, minX, maxX, minY, maxY, offsetX, offsetY, nodeWidth, nodeHeight]);

  const centerOnNode = (node) => {
    const el = mapRef.current;
    if (!el || !node) return;
    const targetLeft = Math.max(0, Math.min(node.cx - el.clientWidth / 2, el.scrollWidth - el.clientWidth));
    const targetTop = Math.max(0, Math.min(node.cy - el.clientHeight / 2, el.scrollHeight - el.clientHeight));
    el.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' });
  };

  useEffect(() => {
    if (!centerTrigger || !centerNode) return;
    centerOnNode(centerNode);
  }, [centerTrigger, centerNode]);

  const handlePointerDown = (event) => {
    lastPointerTypeRef.current = event.pointerType || 'mouse';
  };

  const showPreview = (id, anchorElement) => {
    previewAnchorRef.current = anchorElement;
    setPreviewId(String(id));
  };

  const hidePreview = (id) => {
    setPreviewId((current) => {
      if (current === String(id)) {
        previewAnchorRef.current = null;
        return '';
      }
      return current;
    });
  };

  useLayoutEffect(() => {
    if (!previewId) {
      setTooltipLayout((current) => (current.ready ? { ...current, ready: false } : current));
      return undefined;
    }

    const updateTooltipLayout = () => {
      const anchorElement = previewAnchorRef.current;
      const tooltipElement = tooltipRef.current;
      if (!anchorElement || !tooltipElement) return;

      const anchorRect = anchorElement.getBoundingClientRect();
      const tooltipRect = tooltipElement.getBoundingClientRect();
      const viewportWidth = window.innerWidth || 0;
      const viewportHeight = window.innerHeight || 0;
      const prefersBelow = anchorRect.bottom + TOOLTIP_GAP + tooltipRect.height <= viewportHeight - TOOLTIP_MARGIN;
      const placeBelow = prefersBelow || anchorRect.top < tooltipRect.height + TOOLTIP_GAP;
      const top = placeBelow
        ? anchorRect.bottom + TOOLTIP_GAP
        : Math.max(TOOLTIP_MARGIN, anchorRect.top - tooltipRect.height - TOOLTIP_GAP);
      const left = Math.min(
        Math.max(TOOLTIP_MARGIN, anchorRect.left + anchorRect.width / 2 - tooltipRect.width / 2),
        Math.max(TOOLTIP_MARGIN, viewportWidth - tooltipRect.width - TOOLTIP_MARGIN),
      );

      setTooltipLayout({
        left,
        top,
        placement: placeBelow ? 'bottom' : 'top',
        ready: true,
      });
    };

    updateTooltipLayout();
    window.addEventListener('resize', updateTooltipLayout);
    const scrollContainer = mapRef.current;
    scrollContainer?.addEventListener('scroll', updateTooltipLayout, { passive: true });

    return () => {
      window.removeEventListener('resize', updateTooltipLayout);
      scrollContainer?.removeEventListener('scroll', updateTooltipLayout);
    };
  }, [previewId]);

  const activePreviewNode = useMemo(
    () => nodes.find((node) => String(node.id) === previewId) || null,
    [nodes, previewId],
  );

  const activePreviewContent = useMemo(() => {
    if (!activePreviewNode) return null;

    const cooldownStartMs = toMillis(activePreviewNode.cooldownStartAt);
    const cooldownTotalMinutesRaw = Number(activePreviewNode.cooldownTotalMinutes);
    const legacyDays = Number(activePreviewNode.cooldownDays) || 0;
    const cooldownTotalMinutes = Number.isFinite(cooldownTotalMinutesRaw)
      ? cooldownTotalMinutesRaw
      : Math.round(legacyDays * 24 * 60);
    const cooldownTotalMs = cooldownTotalMinutes > 0 ? cooldownTotalMinutes * 60 * 1000 : 0;
    const cooldownRemainingMs = cooldownStartMs && cooldownTotalMs
      ? Math.max(0, cooldownStartMs + cooldownTotalMs - now)
      : 0;
    const showCooldown = activePreviewNode.status !== 'available' && cooldownRemainingMs > 0;
    const cooldownLabel = showCooldown ? formatCooldown(cooldownRemainingMs) : '';
    const rewardRaw = Number(activePreviewNode.destinyReward);
    const rewardValue = Number.isFinite(rewardRaw)
      ? Math.max(0, Math.trunc(rewardRaw))
      : defaultDestinyReward;

    return {
      title: activePreviewNode.title,
      description: String(activePreviewNode.description || '').trim() || 'No description yet.',
      rewardValue,
      cooldownLabel,
      showCooldown,
    };
  }, [activePreviewNode, now, defaultDestinyReward]);

  return (
    <div className="quest-map" ref={mapRef}>
      <div className="quest-map-surface" style={{ width, height }}>
        <svg className="quest-map-lines" width={width} height={height}>
          {edges.map((e) => {
            const segments = buildConnectorSegments(e.from, e.to, nodeWidth, nodeHeight);
            const isActive = e.to.status === 'available';
            return (
              <g key={`${e.from.id}-${e.to.id}`} className={`quest-map-line-group ${isActive ? 'is-active' : ''}`}>
                {segments.map((segment, index) => (
                  <line
                    key={`${e.from.id}-${e.to.id}-${index}`}
                    x1={segment.x1}
                    y1={segment.y1}
                    x2={segment.x2}
                    y2={segment.y2}
                    className={`quest-map-line ${isActive ? 'is-active' : ''}`}
                  />
                ))}
              </g>
            );
          })}
        </svg>

        {ghost.map((g, i) => (
          <div key={i} className="quest-node-ghost" style={{ left: g.x, top: g.y }} />
        ))}

        {nodes.map((p) => {
          const isValidated = validatedSet.has(normalizeProjectId(p.id));
          const cooldownStartMs = toMillis(p.cooldownStartAt);
          const cooldownTotalMinutesRaw = Number(p.cooldownTotalMinutes);
          const legacyDays = Number(p.cooldownDays) || 0;
          const cooldownTotalMinutes = Number.isFinite(cooldownTotalMinutesRaw)
            ? cooldownTotalMinutesRaw
            : Math.round(legacyDays * 24 * 60);
          const cooldownTotalMs = cooldownTotalMinutes > 0 ? cooldownTotalMinutes * 60 * 1000 : 0;
          const cooldownRemainingMs = cooldownStartMs && cooldownTotalMs
            ? Math.max(0, cooldownStartMs + cooldownTotalMs - now)
            : 0;
          const showCooldown = p.status !== 'available' && cooldownRemainingMs > 0;
          const cooldownLabel = showCooldown ? formatCooldown(cooldownRemainingMs) : '';
          const isPreview = previewId === String(p.id);
          return (
          <button
            key={p.id}
            type="button"
            className={`quest-node ${p.status} ${isValidated ? 'is-validated' : ''} ${isPreview ? 'is-preview' : ''}`}
            style={{ left: p._x, top: p._y, width: nodeWidth, minHeight: nodeHeight }}
            onPointerDown={handlePointerDown}
            onMouseEnter={(event) => showPreview(p.id, event.currentTarget)}
            onMouseLeave={() => hidePreview(p.id)}
            onFocus={(event) => showPreview(p.id, event.currentTarget)}
            onBlur={() => hidePreview(p.id)}
            onClick={(event) => {
              if (lastPointerTypeRef.current === 'touch' && previewId !== String(p.id)) {
                showPreview(p.id, event.currentTarget);
                return;
              }
              if (p.status !== 'available') return;
              onSelect(p);
            }}
          >
            <div className="quest-node-dot">
              <div className="quest-node-inner">{p.id}</div>
            </div>
            <div className="quest-node-label">
              <div className="quest-node-title-row">
                <div className="quest-node-title">{p.title}</div>
                {isValidated && <span className="quest-node-badge">Validated</span>}
                {showCooldown && <span className="quest-node-badge cooldown">{cooldownLabel}</span>}
              </div>
              <div className="quest-node-sub">{p.subtitle || (p.status === 'available' ? 'AVAILABLE' : 'LOCKED')}</div>
            </div>
          </button>
        );
        })}
      </div>
      {typeof document !== 'undefined' && activePreviewNode && activePreviewContent && createPortal(
        <div
          ref={tooltipRef}
          className={`quest-node-preview is-floating ${tooltipLayout.ready ? 'is-visible' : ''} ${tooltipLayout.placement === 'top' ? 'is-above' : 'is-below'}`}
          style={{
            left: `${tooltipLayout.left}px`,
            top: `${tooltipLayout.top}px`,
          }}
          role="tooltip"
          aria-hidden={!tooltipLayout.ready}
        >
          <div className="quest-node-preview-title">{activePreviewContent.title}</div>
          <div className="quest-node-preview-desc">{activePreviewContent.description}</div>
          <div className="quest-node-preview-meta">Destiny {activePreviewContent.rewardValue}</div>
        </div>,
        document.body,
      )}
    </div>
  );
}
