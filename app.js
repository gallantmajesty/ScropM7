(function(){
"use strict";

var DEFAULT_JOIN = "analyzing-demographic.tun.ply.gg:19132";
var DEFAULT_HOST = "analyzing-demographic.tun.ply.gg";
var DEFAULT_PORT = "19132";
var cfg = window.TV_CONFIG || {};
var cloudOn = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
var POLL_MS = 4000;
var STALE_MS = 90000;

var cloud = { ok:false, status:null, rules:null, sessions:[], error:"" };
var engine = { installed:false, hasPlayitCfg:false, running:false, state:"idle", message:"", hostName:"", logTail:"" };

var apkUaMatch = (navigator.userAgent || "").match(/ToxicVeinAPK\/(\d+)/);
var installedApkCode = apkUaMatch ? parseInt(apkUaMatch[1], 10) : 0;
var isNativeApp = installedApkCode > 0 || !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
var enginePlugin = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ToxicVeinEngine) || null;

var selectedRange = "24h";
var selectedMetric = "time";
var activePage = "home";
var standbyPendingTimer = null;
var updatePollTimer = null;
var lastRenderedLog = "";

var els = {};
[
  "menuBtn","drawerCloseBtn","navDrawer","drawerBackdrop","navSettingsBtn","drawerVerTag",
  "statusDot","livePill","updateBanner","updateBannerText","updateBannerLink","updateProgressWrap","updateProgressFill",
  "statusText","statusMeta","mainBtn","liveStages","stageWorld","stageTunnel","stageBedrock","actionMsg",
  "joinAddress","joinPort","copyAddrBtn","playersOnline","ramWrap","ramUsed","playerNamesWrap","playerNames",
  "downloadWrap","appVersionTag","memberList",
  "kpiUptime","kpiSessions","kpiRam","kpiData","chartTitle","studioChart","analyticsBars",
  "dbSearch","dbCountPill","dbTableBody","rulesGrid",
  "setupSummaryPill","engineMsg","engHostName","step1Icon","step2Icon","engInstallBtn","engImportPlayitBtn","standbyToggle","copyLogBtn","engLog"
].forEach(function(id){ els[id] = document.getElementById(id); });

function esc(s){
  return String(s == null ? "" : s)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
function fmtMinutes(m){
  m = Math.round(m || 0);
  var h = Math.floor(m/60), r = m%60;
  if(h && r) return h+"h "+r+"m";
  if(h) return h+"h";
  return r+"m";
}
function fmtMb(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "0 MB";
  return mb >= 1024 ? (mb/1024).toFixed(2)+" GB" : Math.round(mb)+" MB";
}
function fmtRam(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "";
  return mb >= 1024 ? (mb/1024).toFixed(1)+" GB RAM" : Math.round(mb)+" MB RAM";
}
function estSessionDataMb(min){
  // ~68 MB cloud world sync (34 down + 34 up) + ~1.5 MB/min (~90 MB/hr) gameplay traffic
  return 68 + Math.max(0, min) * 1.5;
}
function fmtAgo(iso){
  var t = new Date(iso).getTime();
  if(isNaN(t)) return "";
  var min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if(min < 1) return "just now";
  if(min < 60) return min + "m ago";
  var h = Math.round(min / 60);
  if(h < 48) return h + "h ago";
  return Math.round(h / 24) + "d ago";
}
function sbUrl(path){ return cfg.supabaseUrl.replace(/\/$/,"") + "/rest/v1/" + path; }
function sbHeaders(extra){
  return Object.assign({
    "apikey": cfg.supabaseAnonKey,
    "Authorization": "Bearer "+cfg.supabaseAnonKey,
    "Content-Type": "application/json"
  }, extra || {});
}
function sbGet(path){
  return fetch(sbUrl(path), {headers: sbHeaders()}).then(function(r){
    if(!r.ok) throw new Error("Can't connect ("+r.status+")");
    return r.json();
  });
}
function sbInsert(table, body){
  return fetch(sbUrl(table), {
    method:"POST",
    headers: sbHeaders({"Prefer":"return=minimal"}),
    body: JSON.stringify(body)
  }).then(function(r){ if(!r.ok) throw new Error("Request failed ("+r.status+")"); return true; });
}

function currentHost(){
  var st = cloud.status;
  return st && st.is_hosting && st.host_name ? st.host_name : null;
}
function isStale(){
  var st = cloud.status;
  if(!st || !st.is_hosting || !st.heartbeat_at) return false;
  return (Date.now() - new Date(st.heartbeat_at).getTime()) > STALE_MS;
}
function phoneEngineReady(){
  return !!(enginePlugin && engine.installed && engine.hasPlayitCfg);
}
function parseAddr(){
  // Must use the playit tunnel hostname: Minecraft's NetherNet signaling
  // validates the TLS cert for *.tun.ply.gg. A custom CNAME (play.epicvibe.me)
  // is rejected by playit's edge (404 / TLS EOF), causing "Terracotta" on join.
  return { host: DEFAULT_HOST, port: DEFAULT_PORT };
}
function parsePlayerNames(){
  var st = cloud.status;
  if(!st) return [];
  if(Array.isArray(st.players_list)) return st.players_list.filter(Boolean).map(String);
  if(typeof st.players_list === "string" && st.players_list.trim()){
    return st.players_list.split(",").map(function(x){ return x.trim(); }).filter(Boolean);
  }
  return [];
}
function setMsg(text, bad){
  if(!els.actionMsg) return;
  els.actionMsg.textContent = text || "";
  els.actionMsg.className = "feedback" + (bad ? " bad" : "");
}
function copyTextSafe(text, okMsg){
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(function(){ setMsg(okMsg); }).catch(function(){ fallbackCopy(text, okMsg); });
  } else {
    fallbackCopy(text, okMsg);
  }
}
function fallbackCopy(text, okMsg){
  try {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.focus(); ta.select();
    document.execCommand("copy"); document.body.removeChild(ta);
    setMsg(okMsg);
  } catch(e){ setMsg("Long-press to copy.", true); }
}

/* ---------- Navigation Drawer ---------- */
function setDrawer(open){
  if(els.navDrawer){
    els.navDrawer.classList.toggle("open", open);
    els.navDrawer.setAttribute("aria-hidden", open ? "false" : "true");
  }
  if(els.drawerBackdrop) els.drawerBackdrop.hidden = !open;
}
function showPage(name){
  activePage = name;
  ["home","analytics","database","rules","settings"].forEach(function(p){
    var el = document.getElementById("page-" + p);
    if(el) el.hidden = (p !== name);
  });
  Array.prototype.forEach.call(document.querySelectorAll(".nav-item"), function(b){
    b.classList.toggle("active", b.getAttribute("data-page") === name);
  });
  setDrawer(false);
  renderAll();
  window.scrollTo(0, 0);
}
if(els.menuBtn) els.menuBtn.addEventListener("click", function(){ setDrawer(true); });
if(els.drawerCloseBtn) els.drawerCloseBtn.addEventListener("click", function(){ setDrawer(false); });
if(els.drawerBackdrop) els.drawerBackdrop.addEventListener("click", function(){ setDrawer(false); });
Array.prototype.forEach.call(document.querySelectorAll(".nav-item"), function(b){
  b.addEventListener("click", function(){ showPage(b.getAttribute("data-page") || "home"); });
});
Array.prototype.forEach.call(document.querySelectorAll("[data-goto]"), function(b){
  b.addEventListener("click", function(){ showPage(b.getAttribute("data-goto") || "home"); });
});

/* ---------- Rendering ---------- */
function sessionMinutes(s, host){
  if(typeof s.duration_min === "number" && s.duration_min !== null) return s.duration_min;
  var a = new Date(s.started_at).getTime();
  if(isNaN(a)) return 0;
  if(s.ended_at){
    var b = new Date(s.ended_at).getTime();
    return Math.max(0, (b-a)/60000);
  }
  if(s.host_name === host) return Math.max(0, (Date.now()-a)/60000);
  return 0;
}

function renderStatus(){
  var st = cloud.status;
  var host = currentHost();
  var stale = isStale();
  var maxPlayers = (cloud.rules && cloud.rules.max_players) ? cloud.rules.max_players : 5;
  var online = host && st && st.players_online != null ? (Number(st.players_online) || 0) : 0;
  var addr = parseAddr();

  els.joinAddress.textContent = addr.host;
  els.joinPort.textContent = "Port " + addr.port;
  els.playersOnline.textContent = online + " / " + maxPlayers;

  var ramTxt = host ? fmtRam(st && st.ram_mb) : "";
  els.ramWrap.hidden = !ramTxt;
  els.ramUsed.textContent = ramTxt;

  var names = host ? parsePlayerNames() : [];
  els.playerNamesWrap.hidden = names.length === 0;
  els.playerNames.innerHTML = names.map(function(n){ return '<span class="chip">'+esc(n)+'</span>'; }).join("");

  var showStages = !!(engine.running && (engine.state === "starting" || engine.state === "hosting"));
  if(els.liveStages) els.liveStages.hidden = !showStages;
  if(showStages){
    function setStage(el, ok, labelOk, labelWait){
      if(!el) return;
      el.className = "stage-pill " + (ok ? "ok" : "wait");
      el.textContent = ok ? (labelOk + " ✓") : (labelWait + "...");
    }
    setStage(els.stageWorld, !!engine.worldReady, "World", "World");
    setStage(els.stageTunnel, !!engine.tunnelReady, "Tunnel", "Tunnel");
    setStage(els.stageBedrock, !!engine.bdsReady, "Bedrock", engine.signalingReady ? "Finishing" : "Bedrock");
  }

  if(!cloudOn){
    els.statusDot.className = "dot off"; els.livePill.className = "status-pill off";
    els.livePill.textContent = "NO CONFIG"; els.statusText.textContent = "Not connected";
    els.statusMeta.textContent = "Missing database config."; els.mainBtn.disabled = true;
  } else if(!cloud.ok){
    els.statusDot.className = "dot warn"; els.livePill.className = "status-pill warn";
    els.livePill.textContent = "OFFLINE"; els.statusText.textContent = "No internet";
    els.statusMeta.textContent = "Retrying automatically..."; els.mainBtn.disabled = true;
  } else if(engine.running && engine.state === "installing"){
    els.statusDot.className = "dot warn"; els.livePill.className = "status-pill warn";
    els.livePill.textContent = "SETTING UP"; els.statusText.textContent = "Setting up server...";
    els.statusMeta.textContent = engine.message || "Keep app open on Wi-Fi.";
    els.mainBtn.textContent = "Setting up..."; els.mainBtn.className = "big-btn start"; els.mainBtn.disabled = true;
  } else if(engine.running && engine.state === "starting"){
    els.statusDot.className = "dot warn"; els.livePill.className = "status-pill warn";
    els.livePill.textContent = "BOOTING"; els.statusText.textContent = engine.signalingReady ? "Almost ready..." : "Starting server...";
    els.statusMeta.textContent = engine.message || "Waiting for World, Tunnel & Bedrock.";
    els.mainBtn.textContent = "Cancel & Stop"; els.mainBtn.className = "big-btn stop"; els.mainBtn.disabled = false;
  } else if(engine.running && engine.state === "stopping"){
    els.statusDot.className = "dot warn"; els.livePill.className = "status-pill warn";
    els.livePill.textContent = "SAVING"; els.statusText.textContent = "Saving world...";
    els.statusMeta.textContent = engine.message || "Uploading backup...";
    els.mainBtn.textContent = "Saving..."; els.mainBtn.className = "big-btn stop"; els.mainBtn.disabled = true;
  } else if((engine.running && engine.state === "hosting") || (host && !stale)){
    var liveName = (engine.running && engine.activeHost) ? engine.activeHost : host;
    els.statusDot.className = "dot on"; els.livePill.className = "status-pill on";
    els.livePill.textContent = "LIVE"; els.statusText.textContent = liveName ? (liveName + " is hosting") : "Server is LIVE";
    els.statusMeta.textContent = "Tap Copy above and join analyzing-demographic.tun.ply.gg";
    els.mainBtn.textContent = "Stop Server"; els.mainBtn.className = "big-btn stop"; els.mainBtn.disabled = false;
  } else {
    els.statusDot.className = "dot off"; els.livePill.className = "status-pill off";
    els.livePill.textContent = "OFFLINE";
    els.statusText.textContent = host && stale ? (host + " disconnected") : "Server is Offline";
    els.statusMeta.textContent = phoneEngineReady() ? "Tap Start Server to host from this phone." : "Tap Start Server to begin playing.";
    els.mainBtn.textContent = "Start Server"; els.mainBtn.className = "big-btn start"; els.mainBtn.disabled = false;
  }
}

function renderMembers(){
  if(!els.memberList) return;
  var host = currentHost();
  var totals = {};
  (cloud.sessions || []).forEach(function(s){
    if(!s || !s.host_name) return;
    totals[s.host_name] = (totals[s.host_name] || 0) + sessionMinutes(s, host);
  });
  if(host && totals[host] == null) totals[host] = 0;
  var names = Object.keys(totals).sort(function(a, b){
    if(a === host && b !== host) return -1;
    if(b === host && a !== host) return 1;
    return totals[b] - totals[a];
  });
  els.memberList.innerHTML = names.length ? names.slice(0, 5).map(function(n){
    var live = n === host;
    return '<div class="host-row'+(live?' live':'')+'"><strong>'+esc(n)+(live?' • Now':'')+'</strong><span class="host-time">'+esc(fmtMinutes(totals[n]))+'</span></div>';
  }).join("") : '<div class="empty-text">No sessions yet.</div>';
}

/* ---------- YouTube Studio-style Analytics ---------- */
function rangeCutoff(r){
  if(r === "24h") return Date.now() - 24 * 3600 * 1000;
  if(r === "7d") return Date.now() - 7 * 86400 * 1000;
  if(r === "30d") return Date.now() - 30 * 86400 * 1000;
  return 0;
}

function renderStudioChart(points, unitFmt){
  if(!els.studioChart) return;
  if(!points.length){
    els.studioChart.innerHTML = '<div class="chart-empty">No data in this time range yet.</div>';
    return;
  }
  var W = 520, H = 190, PL = 42, PR = 14, PT = 16, PB = 28;
  var iw = W - PL - PR, ih = H - PT - PB;
  var maxV = Math.max.apply(null, points.map(function(p){ return p.val; }).concat([1]));
  var stepX = points.length > 1 ? iw / (points.length - 1) : 0;

  var coords = points.map(function(p, i){
    var x = PL + (points.length > 1 ? i * stepX : iw / 2);
    var y = PT + ih - (p.val / maxV) * ih;
    return { x: x, y: y, label: p.label, val: p.val };
  });

  var pathD = coords.map(function(c, i){ return (i === 0 ? "M" : "L") + c.x.toFixed(1) + "," + c.y.toFixed(1); }).join(" ");
  var areaD = pathD + " L" + coords[coords.length-1].x.toFixed(1) + "," + (PT + ih) + " L" + coords[0].x.toFixed(1) + "," + (PT + ih) + " Z";

  var grid = [0, 0.5, 1].map(function(f){
    var y = PT + ih - f * ih;
    return '<line x1="'+PL+'" y1="'+y.toFixed(1)+'" x2="'+(W-PR)+'" y2="'+y.toFixed(1)+'" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3,4"/>'
      + '<text x="'+(PL-6)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end" fill="rgba(216,232,208,0.55)" font-size="10">'+esc(unitFmt(maxV*f))+'</text>';
  }).join("");

  var dots = coords.map(function(c){
    return '<circle cx="'+c.x.toFixed(1)+'" cy="'+c.y.toFixed(1)+'" r="3.6" fill="#7dd3fc" stroke="#090b10" stroke-width="1.5"><title>'+esc(c.label + ": " + unitFmt(c.val))+'</title></circle>';
  }).join("");

  var xLabels = "";
  var idxs = coords.length <= 5 ? coords.map(function(_,i){return i;}) : [0, Math.floor((coords.length-1)/2), coords.length-1];
  idxs.forEach(function(i){
    var c = coords[i];
    xLabels += '<text x="'+c.x.toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle" fill="rgba(216,232,208,0.55)" font-size="10">'+esc(c.label)+'</text>';
  });

  els.studioChart.innerHTML =
    '<svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none">'
    + '<defs><linearGradient id="tvArea" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.34"/>'
    + '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01"/></linearGradient></defs>'
    + grid
    + '<path d="'+areaD+'" fill="url(#tvArea)"/>'
    + '<path d="'+pathD+'" fill="none" stroke="#7dd3fc" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>'
    + dots + xLabels + '</svg>';
}

function renderAnalytics(){
  if(!els.kpiUptime) return;
  var host = currentHost();
  var cutoff = rangeCutoff(selectedRange);
  var list = (cloud.sessions || []).filter(function(s){
    var t = new Date(s.started_at).getTime();
    return !isNaN(t) && t >= cutoff;
  }).slice().reverse();

  var totalMin = 0, peakRam = 0, totalData = 0;
  var byHost = {};
  var points = [];

  list.forEach(function(s){
    var m = sessionMinutes(s, host);
    var r = Number(s.peak_ram_mb) || 0;
    var d = estSessionDataMb(m);
    totalMin += m; totalData += d;
    if(r > peakRam) peakRam = r;
    var n = String(s.host_name || "Host");
    if(!byHost[n]) byHost[n] = { min:0, count:0, data:0, maxRam:0 };
    byHost[n].min += m; byHost[n].count += 1; byHost[n].data += d;
    if(r > byHost[n].maxRam) byHost[n].maxRam = r;

    var dt = new Date(s.started_at);
    var lbl = selectedRange === "24h"
      ? dt.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"})
      : dt.toLocaleDateString([], {month:"short", day:"numeric"});
    var val = selectedMetric === "time" ? m : (selectedMetric === "ram" ? r : d);
    points.push({ label: lbl, val: val });
  });

  els.kpiUptime.textContent = fmtMinutes(totalMin);
  els.kpiSessions.textContent = String(list.length);
  els.kpiRam.textContent = peakRam ? fmtRam(peakRam).replace(" RAM","") : "—";
  els.kpiData.textContent = fmtMb(totalData);

  if(els.chartTitle){
    els.chartTitle.textContent = selectedMetric === "time" ? "Playtime trend"
      : (selectedMetric === "ram" ? "Peak RAM trend" : "Est. data usage trend");
  }
  var unitFmt = selectedMetric === "time" ? fmtMinutes : (selectedMetric === "ram" ? function(v){ return Math.round(v)+" MB"; } : fmtMb);
  renderStudioChart(points, unitFmt);

  var hosts = Object.keys(byHost).sort(function(a,b){ return byHost[b].min - byHost[a].min; });
  var maxM = hosts.length ? Math.max(1, byHost[hosts[0]].min) : 1;
  if(els.analyticsBars){
    els.analyticsBars.innerHTML = hosts.length ? hosts.map(function(n){
      var h = byHost[n];
      var pct = Math.max(6, Math.round((h.min / maxM) * 100));
      var cpuTier = h.min >= 120 ? "Heavy" : (h.min >= 20 ? "Normal" : "Light");
      return '<div class="bar-row">'
        + '<div class="bar-top"><strong>'+esc(n)+'</strong><span>'+esc(fmtMinutes(h.min))+' ('+h.count+' run'+(h.count===1?'':'s')+')</span></div>'
        + '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%"></div></div>'
        + '<div class="bar-sub"><span>Est. data: '+esc(fmtMb(h.data))+'</span><span>RAM: '+esc(h.maxRam ? fmtMb(h.maxRam) : "—")+' • CPU: '+cpuTier+'</span></div>'
        + '</div>';
    }).join("") : '<div class="empty-text">No host sessions yet.</div>';
  }
}

function renderDatabase(){
  if(!els.dbTableBody) return;
  var host = currentHost();
  var q = (els.dbSearch && els.dbSearch.value || "").trim().toLowerCase();
  var rows = (cloud.sessions || []).filter(function(s){
    if(!q) return true;
    return String(s.host_name || "").toLowerCase().indexOf(q) !== -1;
  });
  if(els.dbCountPill) els.dbCountPill.textContent = rows.length + " rows";
  els.dbTableBody.innerHTML = rows.length ? rows.map(function(s){
    var m = sessionMinutes(s, host);
    var live = !s.ended_at && s.host_name === host;
    return '<tr>'
      + '<td>'+(live?'<span class="db-live-dot"></span>':'')+'<strong>'+esc(s.host_name || "Host")+'</strong></td>'
      + '<td>'+esc(fmtAgo(s.started_at))+'</td>'
      + '<td>'+esc(fmtMinutes(m))+'</td>'
      + '<td>'+esc(s.peak_ram_mb ? fmtMb(s.peak_ram_mb) : "—")+'</td>'
      + '<td>'+esc(fmtMb(estSessionDataMb(m)))+'</td>'
      + '</tr>';
  }).join("") : '<tr><td colspan="5" class="empty-text">No matching sessions.</td></tr>';
}

function renderRules(){
  if(!els.rulesGrid) return;
  var r = cloud.rules;
  if(!r){ els.rulesGrid.innerHTML = '<div class="empty-text">Loading rules...</div>'; return; }
  var items = [
    ["Max players", r.max_players],
    ["View distance", r.view_distance],
    ["Sim distance", r.sim_distance],
    ["Backups kept", r.keep_backups],
    ["SelfTP default off", r.selftp_default_off ? "Yes" : "No"],
    ["Block deathpos", r.block_deathpos ? "Yes" : "No"]
  ];
  els.rulesGrid.innerHTML = items.map(function(p){
    return '<div class="rule-chip"><span>'+esc(p[0])+'</span><strong>'+esc(p[1])+'</strong></div>';
  }).join("");
}

function renderEngine(){
  if(!enginePlugin) return;
  if(els.navSettingsBtn) els.navSettingsBtn.hidden = false;

  var ready = phoneEngineReady();
  var apkLabel = installedApkCode >= 11 ? "v3.0.0"
    : (installedApkCode === 10 ? "v2.0.7 (old)"
    : (installedApkCode === 9 ? "v2.0.6 (old)"
    : (installedApkCode === 8 ? "v2.0.5 (old)"
    : (installedApkCode === 7 ? "v2.0.4 (old)"
    : (installedApkCode === 6 ? "v2.0.3 (old)" : "web")))));
  if(els.setupSummaryPill){
    els.setupSummaryPill.textContent = engine.running ? engine.state.toUpperCase() : (ready ? "Ready • " + apkLabel : apkLabel);
    els.setupSummaryPill.className = "mini-pill" + (ready ? " ready" : "");
  }
  if(els.engineMsg){
    els.engineMsg.textContent = ready ? "This phone is ready — just tap Start Server on Home." : (engine.message || "Finish these 2 steps once.");
  }
  function mark(iconEl, btnEl, done, doneText, todoText){
    if(!iconEl || !btnEl) return;
    iconEl.className = "step-dot" + (done ? " done" : "");
    iconEl.textContent = done ? "✓" : iconEl.getAttribute("data-num");
    btnEl.textContent = done ? doneText : todoText;
    btnEl.className = "step-btn" + (done ? " done" : "");
    btnEl.disabled = !!engine.running;
  }
  if(els.step1Icon && !els.step1Icon.getAttribute("data-num")){
    els.step1Icon.setAttribute("data-num","1");
    if(els.step2Icon) els.step2Icon.setAttribute("data-num","2");
  }
  mark(els.step1Icon, els.engInstallBtn, !!engine.installed, "Re-run", engine.state==="installing" ? "Working..." : "Set up");
  mark(els.step2Icon, els.engImportPlayitBtn, !!engine.hasPlayitCfg, "Change", "Pick file");
  if(els.engHostName && document.activeElement !== els.engHostName && !els.engHostName.value && engine.hostName){
    els.engHostName.value = engine.hostName;
  }
  var nextLog = engine.logTail || "No logs yet.";
  if(els.engLog && nextLog !== lastRenderedLog){
    els.engLog.textContent = nextLog;
    lastRenderedLog = nextLog;
  }
}

function renderAll(){
  renderStatus();
  renderMembers();
  if(activePage === "analytics") renderAnalytics();
  if(activePage === "database") renderDatabase();
  if(activePage === "rules") renderRules();
  renderEngine();
}

function maybeAutoHandoff(){
  if(!els.standbyToggle || !els.standbyToggle.checked) return;
  if(!cloud.ok || !phoneEngineReady() || engine.running) return;
  var host = currentHost();
  if(host && !isStale()){
    if(standbyPendingTimer){ clearTimeout(standbyPendingTimer); standbyPendingTimer = null; }
    return;
  }
  if(standbyPendingTimer) return;
  var delay = 3000 + Math.floor(Math.random() * 7000);
  setMsg("Standby ready — taking over in " + Math.round(delay/1000) + "s...");
  standbyPendingTimer = setTimeout(function(){
    standbyPendingTimer = null;
    if(!els.standbyToggle.checked || engine.running) return;
    if(currentHost() && !isStale()) return;
    var name = (els.engHostName && els.engHostName.value.trim()) || engine.hostName || "AndroidHost";
    enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN}).then(refreshEngine).catch(function(){});
  }, delay);
}

/* ---------- Events ---------- */
els.mainBtn.addEventListener("click", function(){
  var host = currentHost();
  var live = !!(host && !isStale());

  if(live || (enginePlugin && engine.running && engine.state === "starting")){
    els.mainBtn.disabled = true;
    if(enginePlugin && engine.running){
      setMsg("Saving world to cloud and stopping...");
      enginePlugin.stopHost().then(refreshEngine).catch(function(e){ setMsg(e.message, true); });
      return;
    }
    sbInsert("tv_commands", {command_text:"HOST_STOP", issued_by:host, status:"queued"})
      .then(function(){ setMsg("Stopping server & saving world..."); return sync(); })
      .catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }
  if(enginePlugin && !engine.installed){
    setMsg("First-time setup started — please stay on Wi-Fi...");
    els.mainBtn.disabled = true;
    enginePlugin.installRuntime().then(refreshEngine).catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }
  if(phoneEngineReady()){
    var name = (els.engHostName && els.engHostName.value.trim()) || engine.hostName || "AndroidHost";
    setMsg("Starting server on this phone...");
    els.mainBtn.disabled = true;
    enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN})
      .then(refreshEngine).catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }
  if(enginePlugin && !engine.hasPlayitCfg){
    showPage("settings");
    setMsg("Pick your tunnel file once in Host Settings.", true);
    return;
  }
  els.mainBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_START", issued_by:"host", status:"queued"})
    .then(function(){ setMsg("Start request sent!"); return sync(); })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

els.copyAddrBtn.addEventListener("click", function(){
  copyTextSafe(DEFAULT_HOST, "Copied: " + DEFAULT_HOST + " (Port " + DEFAULT_PORT + ")");
});

Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(btn){
  btn.addEventListener("click", function(){
    selectedRange = btn.getAttribute("data-range") || "24h";
    Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(b){ b.classList.toggle("active", b === btn); });
    renderAnalytics();
  });
});
Array.prototype.forEach.call(document.querySelectorAll(".metric-tab"), function(btn){
  btn.addEventListener("click", function(){
    selectedMetric = btn.getAttribute("data-metric") || "time";
    Array.prototype.forEach.call(document.querySelectorAll(".metric-tab"), function(b){ b.classList.toggle("active", b === btn); });
    renderAnalytics();
  });
});
if(els.dbSearch) els.dbSearch.addEventListener("input", renderDatabase);
if(els.copyLogBtn) els.copyLogBtn.addEventListener("click", function(){ copyTextSafe((els.engLog && els.engLog.textContent) || "No logs yet.", "Log copied!"); });

if(els.standbyToggle){
  try {
    var sv = localStorage.getItem("tv_standby");
    els.standbyToggle.checked = (sv === null) ? true : (sv === "1");
  } catch(e){ els.standbyToggle.checked = true; }
  els.standbyToggle.addEventListener("change", function(){
    try { localStorage.setItem("tv_standby", els.standbyToggle.checked ? "1" : "0"); } catch(e){}
    if(els.standbyToggle.checked) maybeAutoHandoff();
    else if(standbyPendingTimer){ clearTimeout(standbyPendingTimer); standbyPendingTimer = null; }
  });
}

if(enginePlugin){
  if(els.engInstallBtn) els.engInstallBtn.addEventListener("click", function(){
    setMsg("Installing server files — stay on Wi-Fi...");
    enginePlugin.installRuntime().then(refreshEngine).catch(function(e){ setMsg(e.message, true); });
  });
  if(els.engImportPlayitBtn) els.engImportPlayitBtn.addEventListener("click", function(){
    enginePlugin.importConfig({kind:"playit"}).then(function(){ setMsg("Tunnel file added."); return refreshEngine(); }).catch(function(e){ setMsg(e.message, true); });
  });
  if(els.engHostName) els.engHostName.addEventListener("change", function(){
    enginePlugin.setHostName({name: els.engHostName.value.trim()}).catch(function(){});
  });
}

/* ---------- Self-updater ---------- */
function stopUpdatePoll(){ if(updatePollTimer){ clearInterval(updatePollTimer); updatePollTimer = null; } }
function resetUpdateBtn(){
  if(els.updateBannerLink){ els.updateBannerLink.textContent = "Update"; els.updateBannerLink.classList.remove("busy"); }
}
function pollSelfUpdate(){
  if(!enginePlugin || typeof enginePlugin.getUpdateStatus !== "function") return;
  stopUpdatePoll();
  updatePollTimer = setInterval(function(){
    enginePlugin.getUpdateStatus().then(function(st){
      if(!st) return;
      var pct = Math.max(0, Math.min(100, Number(st.progress) || 0));
      if(els.updateProgressWrap) els.updateProgressWrap.hidden = false;
      if(els.updateProgressFill) els.updateProgressFill.style.width = pct + "%";
      if(st.downloading){
        if(els.updateBannerText) els.updateBannerText.textContent = "Downloading..." + (st.totalMb > 0 ? " " + st.downloadedMb + "/" + st.totalMb + " MB" : "");
        if(els.updateBannerLink){ els.updateBannerLink.textContent = pct + "%"; els.updateBannerLink.classList.add("busy"); }
      } else if(st.error){
        stopUpdatePoll(); resetUpdateBtn();
        if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
        setMsg(st.error, true);
      } else if(pct >= 100){
        stopUpdatePoll(); resetUpdateBtn();
        if(els.updateBannerText) els.updateBannerText.textContent = "Tap Update in Android popup";
      }
    }).catch(function(){});
  }, 400);
}
if(els.updateBannerLink){
  els.updateBannerLink.addEventListener("click", function(e){
    e.preventDefault();
    var url = els.updateBannerLink.href || "https://scropm7.vercel.app/ToxicVeinHost.apk";
    if(enginePlugin && typeof enginePlugin.downloadAndInstallUpdate === "function" && installedApkCode >= 6){
      if(els.updateBannerLink.classList.contains("busy")) return;
      els.updateBannerLink.textContent = "Starting..."; els.updateBannerLink.classList.add("busy");
      if(els.updateProgressWrap) els.updateProgressWrap.hidden = false;
      enginePlugin.downloadAndInstallUpdate({url: url}).then(function(res){
        if(res && res.status === "need_permission"){
          resetUpdateBtn(); if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
          setMsg("Turn on 'Allow from this source', then tap Update again."); return;
        }
        pollSelfUpdate();
      }).catch(function(err){ resetUpdateBtn(); setMsg((err && err.message) || "Update failed.", true); });
      return;
    }
    copyTextSafe(url, "Link copied — paste in Chrome to update.");
  });
}

/* ---------- Sync ---------- */
function refreshEngine(){
  if(!enginePlugin) return Promise.resolve();
  return enginePlugin.getState().then(function(st){
    engine = Object.assign(engine, st || {});
    renderAll();
  }).catch(function(){});
}
function sync(){
  if(!cloudOn){ renderAll(); return Promise.resolve(); }
  return Promise.all([
    sbGet("tv_status?id=eq.1&select=*"),
    sbGet("tv_rules?id=eq.1&select=*"),
    sbGet("tv_sessions?select=id,host_name,started_at,ended_at,duration_min,peak_ram_mb&order=started_at.desc&limit=500")
  ]).then(function(res){
    cloud.status = (res[0] && res[0][0]) || null;
    cloud.rules = (res[1] && res[1][0]) || null;
    cloud.sessions = res[2] || [];
    cloud.ok = true; cloud.error = "";
    renderAll();
    maybeAutoHandoff();
  }).catch(function(e){
    cloud.ok = false; cloud.error = (e && e.message) || "Offline";
    renderAll();
  });
}
function checkAppVersion(){
  fetch("./version.json?t=" + Date.now(), {cache:"no-store"})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(v){
      if(!v) return;
      if(els.appVersionTag && v.webVersion) els.appVersionTag.textContent = "v" + v.webVersion;
      if(els.drawerVerTag && v.webVersion) els.drawerVerTag.textContent = "v" + v.webVersion;
      if(els.downloadWrap && isNativeApp) els.downloadWrap.style.display = "none";
      if(els.updateBanner && isNativeApp && v.apkVersionCode && installedApkCode > 0 && Number(v.apkVersionCode) > installedApkCode){
        els.updateBanner.hidden = false;
        els.updateBannerText.textContent = "New app update (v" + (v.apkVersion || v.apkVersionCode) + ")";
        if(v.apkUrl) els.updateBannerLink.href = v.apkUrl;
      }
    }).catch(function(){});
}

if(isNativeApp && els.downloadWrap) els.downloadWrap.style.display = "none";
if("serviceWorker" in navigator){
  window.addEventListener("load", function(){ navigator.serviceWorker.register("./sw.js").catch(function(){}); });
}
setInterval(function(){ sync(); refreshEngine(); }, POLL_MS);
document.addEventListener("visibilitychange", function(){ if(!document.hidden){ sync(); refreshEngine(); } });
window.addEventListener("online", sync);

checkAppVersion();
refreshEngine();
sync();
})();
