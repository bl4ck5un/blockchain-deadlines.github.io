
// ── Module state ───────────────────────────────────────────
var _svg = null;
var _svgConfs = [];
var _svgGraph = {};
var _selectedId = null;

// ── Notification date parser ───────────────────────────────

function parseNotificationDate(note) {
  if (!note) return null;
  // Matches "notification YYYY-MM-DD" or "notification: YYYY-MM-DD"
  var m = note.match(/notification[:\s]+(\d{4}-\d{2}-\d{2})/i);
  if (m) return moment(m[1], 'YYYY-MM-DD');
  return null;
}

// ── Data loading (Jekyll Liquid injects conference data) ───

function loadConferences() {
  addUtcTimeZones();
  var result = [];
  {% for conf in site.data.conferences %}{% unless conf.inactive %}
  result.push({
    id: {{ conf.id | jsonify }},
    title: {{ conf.title | jsonify }},
    year: {{ conf.year }},
    note: {{ conf.note | default: "" | jsonify }},
    deadline_str: {{ conf.deadline | jsonify }},
    timezone: {{ conf.timezone | default: "UTC" | jsonify }},
    sub: {{ conf.sub | jsonify }},
    link: {{ conf.link | jsonify }},
    place: {{ conf.place | jsonify }},
    date: {{ conf.date | jsonify }},
  });
  {% endunless %}{% endfor %}

  result.forEach(function (c) {
    c.deadline_m = moment.tz(c.deadline_str, 'YYYY-MM-DD HH:mm:ss', c.timezone);
    c.notification_m = parseNotificationDate(c.note);
  });

  result.sort(function (a, b) {
    return a.deadline_m.valueOf() - b.deadline_m.valueOf();
  });

  // Assign round labels for multi-round conferences (same title + year)
  var roundGroups = {};
  result.forEach(function (c) {
    var key = c.title + '|' + c.year;
    if (!roundGroups[key]) roundGroups[key] = [];
    roundGroups[key].push(c);
  });
  Object.keys(roundGroups).forEach(function (key) {
    var group = roundGroups[key];
    if (group.length > 1) {
      group.forEach(function (c, i) {
        c.round = 'R' + (i + 1);
      });
    }
  });

  return result;
}

// ── Graph building ─────────────────────────────────────────
// Edge A → B exists when notification(A) is before deadline(B),
// meaning you can get A's result and still submit to B.

function buildGraph(confs) {
  var edges = {}, revEdges = {};
  confs.forEach(function (c) { edges[c.id] = []; revEdges[c.id] = []; });

  confs.forEach(function (a) {
    if (!a.notification_m) return;
    confs.forEach(function (b) {
      // Skip different rounds of the same conference (same title + year)
      if (a.id === b.id || (a.title === b.title && a.year === b.year)) return;
      if (a.notification_m.isBefore(b.deadline_m)) {
        edges[a.id].push(b.id);
        revEdges[b.id].push(a.id);
      }
    });
  });

  return { edges: edges, revEdges: revEdges };
}

// ── Display label helper ───────────────────────────────────

function confLabel(c) {
  var base = c.title + ' \'' + String(c.year).slice(2);
  return c.round ? base + ' ' + c.round : base;
}

// ── SVG helpers ────────────────────────────────────────────

var _svgNS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  var el = document.createElementNS(_svgNS, tag);
  Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
  return el;
}

function svgText(x, y, text, attrs) {
  var el = document.createElementNS(_svgNS, 'text');
  el.setAttribute('x', x); el.setAttribute('y', y);
  el.setAttribute('font-family', 'sans-serif');
  Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
  el.textContent = text;
  return el;
}

// ── Timeline rendering ─────────────────────────────────────

var LW = 138; // label column width
var RH = 32;  // row height
var MT = 38;  // margin top (for axis labels)
var MR = 24;  // margin right

function renderTimeline(confs, graph) {
  _svgConfs = confs;
  _svgGraph = graph;
  _selectedId = null;

  var container = document.getElementById('timeline-container');
  container.innerHTML = '';

  if (!confs.length) {
    container.innerHTML = '<p class="text-muted p-3">No conferences match the current filters.</p>';
    return;
  }

  var W = Math.max(container.clientWidth || 700, 520);
  var TW = W - LW - MR;
  var H = MT + confs.length * RH + 16;

  // Date range: earliest deadline - 3 weeks … latest (deadline or notification) + 3 weeks
  var t0 = confs[0].deadline_m.clone().subtract(3, 'weeks');
  var t1 = confs[confs.length - 1].deadline_m.clone();
  confs.forEach(function (c) {
    if (c.notification_m && c.notification_m.isAfter(t1)) t1 = c.notification_m.clone();
  });
  t1.add(3, 'weeks');
  var span = Math.max(t1.valueOf() - t0.valueOf(), 1);

  function tx(m) {
    return Math.round(LW + (m.valueOf() - t0.valueOf()) / span * TW);
  }

  var svg = svgEl('svg', { width: W, height: H });
  svg.style.display = 'block';
  _svg = svg;

  // Vertical separator between label area and timeline
  svg.appendChild(svgEl('line', { x1: LW, y1: 0, x2: LW, y2: H, stroke: '#dee2e6', 'stroke-width': 1 }));

  // Month ticks & labels
  var cur = t0.clone().startOf('month');
  while (cur.isBefore(t1)) {
    var x = tx(cur);
    if (x >= LW && x < W - MR) {
      svg.appendChild(svgEl('line', { x1: x, y1: MT - 6, x2: x, y2: H - 8, stroke: '#e9ecef', 'stroke-width': 1 }));
      svg.appendChild(svgText(x + 3, MT - 12, cur.format('MMM YY'), { 'font-size': 10, fill: '#6c757d' }));
    }
    cur.add(1, 'month');
  }

  // Today marker (dashed vertical line)
  var now = moment();
  if (now.isAfter(t0) && now.isBefore(t1)) {
    svg.appendChild(svgEl('line', {
      x1: tx(now), y1: MT - 6, x2: tx(now), y2: H - 8,
      stroke: '#6c757d', 'stroke-width': 1.5, 'stroke-dasharray': '4,2'
    }));
  }

  // Conference rows
  confs.forEach(function (c, i) {
    var y = MT + i * RH;
    var rowFill = i % 2 === 0 ? '#f8f9fa' : '#ffffff';

    var row = svgEl('rect', { x: 0, y: y, width: W, height: RH, fill: rowFill, id: 'pr-' + c.id });
    row.style.cursor = 'pointer';
    row.addEventListener('click', makeClickHandler(c.id));
    svg.appendChild(row);

    var lbl = svgText(5, y + RH / 2 + 4, confLabel(c),
      { 'font-size': 12, fill: '#343a40' });
    lbl.style.cursor = 'pointer';
    lbl.addEventListener('click', makeClickHandler(c.id));
    svg.appendChild(lbl);

    var dx = tx(c.deadline_m);

    // Orange bar: review window from deadline to notification
    if (c.notification_m) {
      var nx = tx(c.notification_m);
      if (nx > dx) {
        var bar = svgEl('rect', {
          x: dx, y: y + RH / 2 - 5,
          width: nx - dx, height: 10,
          fill: '#fd7e14', opacity: 0.75, rx: 2, id: 'pb-' + c.id
        });
        bar.style.cursor = 'pointer';
        bar.addEventListener('click', makeClickHandler(c.id));
        svg.appendChild(bar);
      }
    }

    // Red dot: submission deadline
    var dot = svgEl('circle', { cx: dx, cy: y + RH / 2, r: 5, fill: '#dc3545', id: 'pd-' + c.id });
    dot.style.cursor = 'pointer';
    dot.addEventListener('click', makeClickHandler(c.id));
    svg.appendChild(dot);
  });

  container.appendChild(svg);
}

function makeClickHandler(id) {
  return function () { onConfClick(id); };
}

// ── Timeline interaction ───────────────────────────────────

function onConfClick(id) {
  if (_selectedId === id) {
    _selectedId = null;
    resetHighlights();
    resetGraphHighlights();
    updateInfoPanel(null);
    return;
  }
  _selectedId = id;
  resetHighlights();
  resetGraphHighlights();

  setRowBg(id, '#fff3cd');
  (_svgGraph.edges[id] || []).forEach(function (nid) { setRowBg(nid, '#d4edda'); });
  (_svgGraph.revEdges[id] || []).forEach(function (pid) { setRowBg(pid, '#cce5ff'); });

  if (_cy) {
    _cy.$('#' + id).addClass('selected');
    (_graphGraph.edges[id] || []).forEach(function (nid) {
      _cy.$('#' + nid).addClass('successor');
      _cy.$('#e-' + id + '-' + nid).addClass('outgoing');
    });
    (_graphGraph.revEdges[id] || []).forEach(function (pid) {
      _cy.$('#' + pid).addClass('predecessor');
      _cy.$('#e-' + pid + '-' + id).addClass('incoming');
    });
  }

  updateInfoPanel(id);
}

function setRowBg(id, color) {
  var el = _svg && _svg.querySelector('#pr-' + id);
  if (el) el.setAttribute('fill', color);
}

function resetHighlights() {
  if (!_svg) return;
  _svgConfs.forEach(function (c, i) {
    setRowBg(c.id, i % 2 === 0 ? '#f8f9fa' : '#ffffff');
  });
}

// ── Info panel ─────────────────────────────────────────────

function updateInfoPanel(id) {
  var panel = document.getElementById('info-panel');
  if (!id) {
    panel.innerHTML = '<p class="text-muted small">Click a conference in the timeline to see its connections.</p>';
    return;
  }

  var conf = _svgConfs.find(function (c) { return c.id === id; });
  if (!conf) return;

  function makeList(ids, label, bgColor, textColor, dateField, dateLabel) {
    if (!ids || !ids.length) return '';
    var items = ids.map(function (nid) {
      var c = _svgConfs.find(function (x) { return x.id === nid; });
      if (!c) return '';
      var d = c[dateField] ? c[dateField].format('MMM D') : '?';
      return '<li>' + confLabel(c) + ' <span class="text-muted">(' + dateLabel + ' ' + d + ')</span></li>';
    }).filter(Boolean).join('');
    return '<div class="small mb-2">'
      + '<span class="badge px-2 py-1 mr-1" style="background:' + bgColor + ';color:' + textColor + ';">' + label + ' (' + ids.length + ')</span>'
      + '<ul class="mb-0 mt-1">' + items + '</ul></div>';
  }

  var html = '<div class="card border-warning mb-2"><div class="card-body py-2">'
    + '<h6 class="card-title mb-1"><a href="' + conf.link + '" target="_blank">' + confLabel(conf) + '</a></h6>'
    + '<div class="small text-muted">Deadline: <strong>' + conf.deadline_m.format('MMM D, YYYY') + '</strong>';

  if (conf.notification_m) {
    html += ' &nbsp;|&nbsp; Notification: <strong>' + conf.notification_m.format('MMM D, YYYY') + '</strong>';
  } else {
    html += ' &nbsp;|&nbsp; <em>Notification date not listed</em>';
  }
  html += '</div></div></div>';

  var successors = _svgGraph.edges[id] || [];
  var predecessors = _svgGraph.revEdges[id] || [];

  html += makeList(successors, '&#9654; Can submit next to', '#d4edda', '#155724', 'deadline_m', 'deadline');
  if (!successors.length) {
    html += '<div class="small text-muted mb-2">'
      + (conf.notification_m
        ? 'No conferences in the current selection have a deadline after ' + conf.notification_m.format('MMM D') + '.'
        : 'Notification date unknown — cannot start a chain from this conference.')
      + '</div>';
  }

  html += makeList(predecessors, '&#9664; Can chain from', '#cce5ff', '#004085', 'notification_m', 'notif.');
  if (!predecessors.length) {
    html += '<div class="small text-muted">No conferences in the current selection can chain into this one.</div>';
  }

  panel.innerHTML = html;
}

// ── Graph view (Cytoscape.js + dagre) ──────────────────────

var _cy = null;
var _graphConfs = [];
var _graphGraph = {};

function renderGraph(confs, graph) {
  _graphConfs = confs;
  _graphGraph = graph;

  var container = document.getElementById('graph-container');
  container.innerHTML = '';

  if (_cy) { _cy.destroy(); _cy = null; }

  if (!confs.length) {
    container.innerHTML = '<p class="text-muted p-3">No conferences match the current filters.</p>';
    return;
  }

  // Cytoscape needs a sized div
  var cyDiv = document.createElement('div');
  cyDiv.style.width = '100%';
  cyDiv.style.height = Math.max(400, Math.min(800, confs.length * 16 + 150)) + 'px';
  container.appendChild(cyDiv);

  var elements = [];

  confs.forEach(function (c) {
    elements.push({
      group: 'nodes',
      data: {
        id: c.id,
        label: confLabel(c),
        hasNotif: !!c.notification_m
      }
    });
  });

  confs.forEach(function (a) {
    (graph.edges[a.id] || []).forEach(function (bid) {
      elements.push({
        group: 'edges',
        data: { id: 'e-' + a.id + '-' + bid, source: a.id, target: bid }
      });
    });
  });

  _cy = cytoscape({
    container: cyDiv,
    elements: elements,
    style: [
      {
        selector: 'node',
        style: {
          'label': 'data(label)',
          'font-size': 11,
          'font-family': 'sans-serif',
          'text-valign': 'center',
          'text-halign': 'center',
          'width': 'label',
          'height': 24,
          'padding': '6px',
          'shape': 'roundrectangle',
          'background-color': '#ffffff',
          'border-width': 1.5,
          'border-color': '#6c757d',
          'color': '#343a40',
          'cursor': 'pointer'
        }
      },
      {
        selector: 'node[?hasNotif]',
        style: {
          'border-width': 2,
          'border-color': '#495057',
          'color': '#212529'
        }
      },
      {
        selector: 'node[!hasNotif]',
        style: {
          'border-width': 1,
          'border-color': '#ced4da',
          'color': '#adb5bd',
          'border-style': 'dashed'
        }
      },
      {
        selector: 'edge',
        style: {
          'width': 1.5,
          'line-color': '#adb5bd',
          'target-arrow-color': '#adb5bd',
          'target-arrow-shape': 'triangle',
          'curve-style': 'bezier',
          'opacity': 0.45
        }
      },
      {
        selector: 'node.selected',
        style: {
          'background-color': '#fff3cd',
          'border-color': '#ffc107',
          'border-width': 2.5,
          'color': '#212529'
        }
      },
      {
        selector: 'node.successor',
        style: {
          'background-color': '#d4edda',
          'border-color': '#28a745',
          'border-width': 2,
          'color': '#155724'
        }
      },
      {
        selector: 'node.predecessor',
        style: {
          'background-color': '#cce5ff',
          'border-color': '#0d6efd',
          'border-width': 2,
          'color': '#004085'
        }
      },
      {
        selector: 'edge.outgoing',
        style: {
          'line-color': '#28a745',
          'target-arrow-color': '#28a745',
          'width': 2,
          'opacity': 0.9
        }
      },
      {
        selector: 'edge.incoming',
        style: {
          'line-color': '#0d6efd',
          'target-arrow-color': '#0d6efd',
          'width': 2,
          'opacity': 0.9
        }
      }
    ],
    layout: {
      name: 'dagre',
      rankDir: 'LR',
      nodeSep: 14,
      rankSep: 48,
      padding: 16
    }
  });

  _cy.on('tap', 'node', function (evt) {
    onGraphNodeClick(evt.target.data('id'));
  });

  _cy.on('tap', function (evt) {
    if (evt.target === _cy) {
      _selectedId = null;
      resetGraphHighlights();
      resetHighlights();
      updateInfoPanel(null);
    }
  });

  $('#graph-zoom-in').off('click').on('click', function () {
    if (_cy) _cy.zoom({ level: _cy.zoom() * 1.25, renderedPosition: { x: _cy.width() / 2, y: _cy.height() / 2 } });
  });
  $('#graph-zoom-out').off('click').on('click', function () {
    if (_cy) _cy.zoom({ level: _cy.zoom() * 0.8, renderedPosition: { x: _cy.width() / 2, y: _cy.height() / 2 } });
  });
  $('#graph-zoom-fit').off('click').on('click', function () {
    if (_cy) _cy.fit(undefined, 16);
  });
}

function onGraphNodeClick(id) {
  if (_selectedId === id) {
    _selectedId = null;
    resetGraphHighlights();
    resetHighlights();
    updateInfoPanel(null);
    return;
  }
  _selectedId = id;
  resetGraphHighlights();
  resetHighlights();

  if (_cy) {
    _cy.$('#' + id).addClass('selected');
    (_graphGraph.edges[id] || []).forEach(function (nid) {
      _cy.$('#' + nid).addClass('successor');
      _cy.$('#e-' + id + '-' + nid).addClass('outgoing');
    });
    (_graphGraph.revEdges[id] || []).forEach(function (pid) {
      _cy.$('#' + pid).addClass('predecessor');
      _cy.$('#e-' + pid + '-' + id).addClass('incoming');
    });
  }

  // Sync timeline highlight
  setRowBg(id, '#fff3cd');
  (_svgGraph.edges[id] || []).forEach(function (nid) { setRowBg(nid, '#d4edda'); });
  (_svgGraph.revEdges[id] || []).forEach(function (pid) { setRowBg(pid, '#cce5ff'); });

  updateInfoPanel(id);
}

function resetGraphHighlights() {
  if (!_cy) return;
  _cy.elements().removeClass('selected successor predecessor outgoing incoming');
}

// ── update_filtering override ──────────────────────────────
// This function shadows the one in utils.js for this page.

function update_filtering(data) {
  store.set('{{site.domain}}-subs', data.subs);

  var filtered = paths_conf_all.filter(function (c) {
    return Array.isArray(c.sub) && c.sub.some(function (s) { return data.subs.indexOf(s) >= 0; });
  });

  if ($('#future-only').prop('checked')) {
    var now = moment();
    filtered = filtered.filter(function (c) { return c.deadline_m.isAfter(now); });
  }

  if ($('#notif-required').prop('checked')) {
    filtered = filtered.filter(function (c) { return c.notification_m !== null; });
  }

  var graph = buildGraph(filtered);

  renderTimeline(filtered, graph);
  renderGraph(filtered, graph);

  _selectedId = null;
  updateInfoPanel(null);

  var url = data.subs.length ? page_url + '/?sub=' + data.subs.join() : page_url;
  window.history.pushState('', '', url);
}
