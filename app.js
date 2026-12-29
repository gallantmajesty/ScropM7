(function(){
"use strict";

var DEFAULT_JOIN = "analyzing-demographic.tun.ply.gg:19132";
var DEFAULT_HOST = "analyzing-demographic.tun.ply.gg";
var DEFAULT_PORT = "19132";
var STORAGE_BUCKET = "toxicvein-worlds";
var TELEMETRY_PATH = "analytics/telemetry.json";
var cfg = window.TV_CONFIG || {};
var cloudOn = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
var POLL_MS = 4000;
var STALE_MS = 90000;

var cloud = { ok:false, status:null, rules:null, sessions:[], telemetry:null, error:"" };
var engine = { installed:false, hasPlayitCfg:false, running:false, state:"idle", message:"", hostName:"", logTail:"" };

var apkUaMatch = (navigator.userAgent || "").match(/ToxicVeinAPK\/(\d+)/);
var installedApkCode = apkUaMatch ? parseInt(apkUaMatch[1], 10) : 0;
var isNativeApp = document.documentElement.classList.contains("mode-app")
  || installedApkCode > 0
  || !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
var enginePlugin = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ToxicVeinEngine) || null;
var toastTimer = null;

var selectedRange = "24h";
var selectedMetric = "active";
var selectedDbFilter = "all";
var activePage = "home";
var standbyPendingTimer = null;
var updatePollTimer = null;
var lastRenderedLog = "";
var lastTelemetryFetch = 0;
var chartState = null;
var latestVersionInfo = null;
var pendingAutoUpdateUrl = "";
var syncDoneTimer = null;
var fastPollTimer = null;
var stopStartedAt = 0;

var els = {};
[
  "menuBtn","drawerCloseBtn","navDrawer","drawerBackdrop","navSettingsBtn","drawerVerTag",
  "statusDot","livePill","updateBanner","updateBannerText","updateBannerLink","updateProgressWrap","updateProgressFill",
  "statusText","statusMeta","mainBtn","liveStages","stageWorld","stageTunnel","stageBedrock","actionMsg",
  "joinAddress","joinPort","copyAddrBtn","playersOnline","ramWrap","ramUsed","playerNamesWrap","playerNames",
  "downloadWrap","appVersionTag","memberList",
  "studioRangeSub","telemetryScopePill","legacyNotice",
  "kpiActive","kpiActiveSub","kpiUptime","kpiUptimeSub","kpiPlayers","kpiPlayersSub","kpiRam","kpiRamSub",
  "chartTitle","chartLegend","chartDelta","chartTooltip","studioChart",
  "rtPulseDot","rtStatusSub","rtPlayersNow","rtPlayersStrip","effActiveLbl","effIdleLbl","effActiveFill","effIdleFill","sparkRangeLbl","rtSparkline",
  "analyticsBars","playerLeaderboard",
  "dbSearch","dbCountPill","dbTableBody","rulesGrid",
  "setupSummaryPill","engineMsg","engHostName","step1Icon","step2Icon","engInstallBtn","engImportPlayitBtn","standbyToggle","copyLogBtn","engLog",
  "permChecklist","permNotifIcon","permNotifBtn","permBatIcon","permBatBtn","permInstIcon","permInstBtn",
  "hostLockBanner","webNavDot","webHeroDot","webHeroStatus","webJoinAddr","webCopyAddrBtn","webHostLockNote",
  "webApkVer","webLiveBadge","webHostName","webPlayersOnline","webRamUsed","webViewDist","webPlayerChips","webTopHosts","webToast",
  "syncProgressBox","syncLabel","syncEtaPill","syncBarFill","syncSub"
].forEach(function(id){ els[id] = document.getElementById(id); });

function esc(s){
  return String(s==null?"":s).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
function fmtMinutes(m){
  m = Math.max(0, Number(m) || 0);
  if(m < 1) return m > 0 ? Math.max(1, Math.round(m * 60)) + "s" : "0m";
  m = Math.round(m);
  var h = Math.floor(m / 60), r = m % 60;
  if(h && r) return h + "h " + r + "m";
  if(h) return h + "h";
  return r + "m";
}
function fmtShortMin(m){
  m = Math.max(0, Number(m) || 0);
  if(m === 0) return "0m";
  if(m >= 60) return (m / 60).toFixed(m >= 600 ? 0 : 1) + "h";
  if(m < 1) return Math.round(m * 60) + "s";
  return Math.round(m) + "m";
}
function fmtMb(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "0 MB";
  return mb >= 1024 ? (mb / 1024).toFixed(2) + " GB" : Math.round(mb) + " MB";
}
function fmtBytes(b){
  b = Number(b) || 0;
  if(b <= 0) return "0 MB";
  var mb = b / (1024 * 1024);
  return fmtMb(mb);
}
function fmtRam(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "";
  return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : Math.round(mb) + " MB";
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
    "Authorization": "Bearer " + cfg.supabaseAnonKey,
    "Content-Type": "application/json"
  }, extra || {});
}
function sbGet(path){
  return fetch(sbUrl(path), { headers: sbHeaders(), cache: "no-store" })
    .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
}
function sbInsert(path, body){
  return fetch(sbUrl(path), {
    method: "POST",
    headers: sbHeaders({"Prefer":"return=representation"}),
    body: JSON.stringify(body)
  }).then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
}
function fetchTelemetry(){
  var url = cfg.supabaseUrl.replace(/\/$/,"") + "/storage/v1/object/authenticated/" + STORAGE_BUCKET + "/" + TELEMETRY_PATH + "?t=" + Date.now();
  return fetch(url, {
    headers: {
      "apikey": cfg.supabaseAnonKey,
      "Authorization": "Bearer " + cfg.supabaseAnonKey
    },
    cache: "no-store"
  }).then(function(r){
    if(r.status === 404 || r.status === 400) return null;
    if(!r.ok) return null;
    return r.json();
  }).catch(function(){ return null; });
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
  if(els.actionMsg){
    els.actionMsg.textContent = text || "";
    els.actionMsg.className = "feedback" + (bad ? " bad" : "");
  }
  if(document.documentElement.classList.contains("mode-web") && els.webToast && text){
    els.webToast.textContent = text;
    els.webToast.hidden = false;
    if(toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ els.webToast.hidden = true; }, 2800);
  }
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

/* ---------- Verified Session Normalization (Fixes 8h fake bug) ---------- */
function buildUnifiedSessions(){
  var host = currentHost();
  var liveNow = !!(host && !isStale());
  var telMap = {};
  var telList = (cloud.telemetry && Array.isArray(cloud.telemetry.sessions)) ? cloud.telemetry.sessions : [];
  telList.forEach(function(t){
    if(t && t.id) telMap[t.id] = t;
  });

  // Identify AT MOST ONE live session: newest unclosed row matching active non-stale host within last 12h
  var raw = Array.isArray(cloud.sessions) ? cloud.sessions : [];
  var latestLiveId = null;
  if(liveNow){
    for(var i = 0; i < raw.length; i++){
      var r = raw[i];
      if(!r || r.ended_at) continue;
      if(r.host_name !== host) continue;
      var ageMs = Date.now() - new Date(r.started_at).getTime();
      if(!isNaN(ageMs) && ageMs >= -60000 && ageMs <= 12 * 3600 * 1000){
        latestLiveId = r.id;
        break;
      }
    }
  }

  return raw.map(function(s){
    var startMs = new Date(s.started_at).getTime();
    if(isNaN(startMs)) startMs = 0;
    var tel = telMap[s.id] || null;
    var isLive = (s.id === latestLiveId);
    var endMs = s.ended_at ? new Date(s.ended_at).getTime() : 0;

    var state = "unclosed";
    var uptimeMin = 0;
    var countsInTotal = false;

    if(isLive){
      state = "live";
      var liveWall = startMs ? Math.max(0, Math.min((Date.now() - startMs) / 60000, 12 * 60)) : 0;
      var telUp = tel && tel.server_uptime_sec ? tel.server_uptime_sec / 60 : 0;
      uptimeMin = Math.max(liveWall, telUp);
      countsInTotal = true;
    } else if(s.ended_at && !isNaN(endMs) && endMs >= startMs){
      state = (tel && tel.status === "auto_stopped") ? "auto_stopped"
        : (tel && tel.status === "error" ? "error" : "saved");
      uptimeMin = (typeof s.duration_min === "number" && s.duration_min >= 0)
        ? s.duration_min : (endMs - startMs) / 60000;
      countsInTotal = true;
    } else if(typeof s.duration_min === "number" && s.duration_min > 0){
      // Checkpointed by v3.0.1 before sudden stop / battery loss — use real checkpoint only!
      state = "interrupted";
      uptimeMin = s.duration_min;
      countsInTotal = true;
    } else if(tel && tel.server_uptime_sec > 0){
      state = "interrupted";
      uptimeMin = tel.server_uptime_sec / 60;
      countsInTotal = true;
    } else {
      // Legacy unclosed row (e.g. pre-v3.0.1 PATCH bug) — NEVER inflate with Date.now()-started_at!
      state = "unclosed";
      uptimeMin = 0;
      countsInTotal = false;
    }

    var activeMin = (tel && typeof tel.active_play_sec === "number")
      ? Math.max(0, Math.min(tel.active_play_sec / 60, uptimeMin || tel.active_play_sec / 60))
      : null;
    var playerMinTotal = (tel && typeof tel.player_seconds === "number") ? tel.player_seconds / 60 : null;
    var peakPlayers = (tel && typeof tel.peak_players === "number") ? tel.peak_players : null;
    var cloudBytes = tel ? ((Number(tel.cloud_bytes_down) || 0) + (Number(tel.cloud_bytes_up) || 0)) : null;
    var peakRamMb = (tel && Number(tel.peak_ram_mb) > 0)
      ? Number(tel.peak_ram_mb) : (Number(s.peak_ram_mb) || 0);
    var ramScope = (tel && tel.ram_scope) ? tel.ram_scope : (peakRamMb > 1200 ? "phone" : (peakRamMb > 0 ? "bds" : ""));

    return {
      id: s.id,
      host_name: s.host_name || "Host",
      started_at: s.started_at,
      startMs: startMs,
      ended_at: s.ended_at,
      state: state,
      countsInTotal: countsInTotal,
      uptimeMin: uptimeMin,
      activeMin: activeMin,
      playerMinTotal: playerMinTotal,
      peakPlayers: peakPlayers,
      players: (tel && tel.players && typeof tel.players === "object") ? tel.players : null,
      peakRamMb: peakRamMb,
      ramScope: ramScope,
      cloudBytes: cloudBytes,
      timeline: (tel && Array.isArray(tel.timeline)) ? tel.timeline : []
    };
  });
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
  Array.prototype.forEach.call(document.querySelectorAll(".nav-item, .web-link"), function(b){
    b.classList.toggle("active", b.getAttribute("data-page") === name);
  });
  setDrawer(false);
  renderAll();
  window.scrollTo(0, 0);
}
if(els.menuBtn) els.menuBtn.addEventListener("click", function(){ setDrawer(true); });
if(els.drawerCloseBtn) els.drawerCloseBtn.addEventListener("click", function(){ setDrawer(false); });
if(els.drawerBackdrop) els.drawerBackdrop.addEventListener("click", function(){ setDrawer(false); });
Array.prototype.forEach.call(document.querySelectorAll(".nav-item, .web-link"), function(b){
  b.addEventListener("click", function(){ showPage(b.getAttribute("data-page") || "home"); });
});
Array.prototype.forEach.call(document.querySelectorAll("[data-goto]"), function(b){
  b.addEventListener("click", function(){ showPage(b.getAttribute("data-goto") || "home"); });
});

/* ---------- Home ---------- */
function renderStatus(){
  var st = cloud.status;
  var host = currentHost();
  var stale = isStale();
  var maxPlayers = (cloud.rules && cloud.rules.max_players) ? cloud.rules.max_players : 5;
  var online = host && !stale && st && st.players_online != null ? (Number(st.players_online) || 0) : 0;
  var addr = parseAddr();

  els.joinAddress.textContent = addr.host;
  els.joinPort.textContent = "Port " + addr.port;
  els.playersOnline.textContent = online + " / " + maxPlayers;

  var ramTxt = host && !stale && st && Number(st.ram_mb) > 0
    ? fmtRam(st.ram_mb) + (Number(st.ram_mb) > 1200 ? " phone" : " BDS")
    : "";
  els.ramWrap.hidden = !ramTxt;
  els.ramUsed.textContent = ramTxt;

  var names = host && !stale ? parsePlayerNames() : [];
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

  if(els.hostLockBanner) els.hostLockBanner.hidden = true;

  var isOwnLive = !!(enginePlugin && engine.running && (engine.state === "hosting" || engine.state === "starting"));
  var otherHosting = !!(host && !stale && !engine.running);

  // Live Sync Progress + Timer / ETA bar while stopping (and brief "Sync done ✓" after!)
  if(els.syncProgressBox){
    var isStopping = !!(engine.running && engine.state === "stopping");
    var isDone = (!engine.running && engine.syncStage === "done" && stopStartedAt > 0);
    if(isStopping){
      if(!stopStartedAt) stopStartedAt = Date.now();
      if(syncDoneTimer){ clearTimeout(syncDoneTimer); syncDoneTimer = null; }
      if(!fastPollTimer){
        fastPollTimer = setInterval(refreshEngine, 700);
      }
      var pct = Math.max(0, Math.min(100, Number(engine.syncPct) || 0));
      var stage = engine.syncStage || "saving";
      var stageTxt = stage === "uploading" ? ("Uploading world... " + pct + "%")
        : (stage === "packing" ? "Compressing world..."
        : (stage === "backup" ? "Saving cloud backup..."
        : "Flushing world chunks..."));
      var elapsed = Math.max(0, Math.round((Date.now() - stopStartedAt) / 1000));
      var eta = (typeof engine.syncEtaSec === "number" && engine.syncEtaSec > 0)
        ? ("~" + engine.syncEtaSec + "s left")
        : (elapsed + "s elapsed");
      var subTxt = (engine.syncTotalMb > 0)
        ? (engine.syncDoneMb + " / " + engine.syncTotalMb + " MB • Single upload + instant backup")
        : (elapsed + "s elapsed • Please keep app open until Sync done");
      els.syncProgressBox.hidden = false;
      els.syncProgressBox.className = "sync-box";
      if(els.syncLabel) els.syncLabel.textContent = stageTxt;
      if(els.syncEtaPill) els.syncEtaPill.textContent = eta;
      if(els.syncBarFill) els.syncBarFill.style.width = pct + "%";
      if(els.syncSub) els.syncSub.textContent = subTxt;
    } else if(isDone){
      if(fastPollTimer){ clearInterval(fastPollTimer); fastPollTimer = null; }
      els.syncProgressBox.hidden = false;
      els.syncProgressBox.className = "sync-box done";
      if(els.syncLabel) els.syncLabel.textContent = "Sync done ✓";
      if(els.syncEtaPill) els.syncEtaPill.textContent = "100%";
      if(els.syncBarFill) els.syncBarFill.style.width = "100%";
      if(els.syncSub) els.syncSub.textContent = engine.message || "World saved safely to cloud.";
      if(!syncDoneTimer){
        syncDoneTimer = setTimeout(function(){
          stopStartedAt = 0;
          syncDoneTimer = null;
          if(els.syncProgressBox) els.syncProgressBox.hidden = true;
        }, 4500);
      }
    } else {
      if(fastPollTimer){ clearInterval(fastPollTimer); fastPollTimer = null; }
      els.syncProgressBox.hidden = true;
    }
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
  } else if(isOwnLive){
    var myName = engine.activeHost || host || "You";
    els.statusDot.className = "dot on"; els.livePill.className = "status-pill on";
    els.livePill.textContent = "LIVE"; els.statusText.textContent = myName + " (this phone) is hosting";
    els.statusMeta.textContent = "Tap Copy above and join " + DEFAULT_HOST;
    els.mainBtn.textContent = "Stop Server"; els.mainBtn.className = "big-btn stop"; els.mainBtn.disabled = false;
  } else if(otherHosting){
    els.statusDot.className = "dot on"; els.livePill.className = "status-pill on";
    els.livePill.textContent = "LIVE"; els.statusText.textContent = host + " is hosting";
    els.statusMeta.textContent = "Join " + DEFAULT_HOST + " : " + DEFAULT_PORT;
    els.mainBtn.textContent = host + " is hosting (locked)";
    els.mainBtn.className = "big-btn locked";
    els.mainBtn.disabled = true;
    if(els.hostLockBanner){
      els.hostLockBanner.hidden = false;
      els.hostLockBanner.textContent = host + " has started the server. To continue or take over, " + host + " needs to stop their server first.";
    }
  } else {
    els.statusDot.className = "dot off"; els.livePill.className = "status-pill off";
    els.livePill.textContent = "OFFLINE";
    els.statusText.textContent = host && stale ? (host + " disconnected") : "Server is Offline";
    els.statusMeta.textContent = phoneEngineReady() ? "Tap Start Server to host from this phone." : "Tap Start Server to set up & host on this phone.";
    els.mainBtn.textContent = "Start Server"; els.mainBtn.className = "big-btn start"; els.mainBtn.disabled = false;
  }

  // Update distinct Website Portal DOM (mode-web)
  var webLive = !!(host && !stale);
  var vdRule = (cloud.rules && cloud.rules.view_distance) ? cloud.rules.view_distance : 32;
  if(els.webNavDot) els.webNavDot.className = "dot " + (webLive ? "on" : (cloud.ok ? "off" : "warn"));
  if(els.webHeroDot) els.webHeroDot.className = "dot " + (webLive ? "on" : (cloud.ok ? "off" : "warn"));
  if(els.webHeroStatus){
    els.webHeroStatus.textContent = !cloud.ok ? "Connecting to server status..."
      : (webLive ? ("LIVE • Hosted by " + host) : (host && stale ? (host + " disconnected • Offline") : "OFFLINE • Ready for any Android host"));
  }
  if(els.webJoinAddr) els.webJoinAddr.textContent = addr.host;
  if(els.webLiveBadge){
    els.webLiveBadge.className = "status-pill " + (webLive ? "on" : "off");
    els.webLiveBadge.textContent = webLive ? "LIVE" : "OFFLINE";
  }
  if(els.webHostName) els.webHostName.textContent = webLive ? host : "No one hosting";
  if(els.webPlayersOnline) els.webPlayersOnline.textContent = online + " / " + maxPlayers;
  if(els.webRamUsed) els.webRamUsed.textContent = ramTxt || "—";
  if(els.webViewDist) els.webViewDist.textContent = "Up to " + vdRule + " chunks (in Minecraft)";
  if(els.webPlayerChips){
    els.webPlayerChips.hidden = names.length === 0;
    els.webPlayerChips.innerHTML = names.map(function(n){ return '<span class="chip">'+esc(n)+'</span>'; }).join("");
  }
  if(els.webHostLockNote){
    if(webLive){
      els.webHostLockNote.hidden = false;
      els.webHostLockNote.textContent = host + " has started the server. To continue or host next, " + host + " needs to stop their own server from the ToxicVein app first.";
    } else {
      els.webHostLockNote.hidden = true;
    }
  }
}

function renderMembers(unified){
  if(!els.memberList) return;
  var host = currentHost();
  var liveNow = !!(host && !isStale());
  var totals = {};
  unified.forEach(function(s){
    if(!s.host_name) return;
    if(!totals[s.host_name]) totals[s.host_name] = { uptime: 0, active: 0, hasActive: false, runs: 0, unclosed: 0, live: false };
    var t = totals[s.host_name];
    if(s.countsInTotal){
      t.uptime += s.uptimeMin;
      t.runs += 1;
      if(s.activeMin !== null){ t.active += s.activeMin; t.hasActive = true; }
    } else {
      t.unclosed += 1;
    }
    if(s.state === "live") t.live = true;
  });
  if(liveNow && host && !totals[host]){
    totals[host] = { uptime: 0, active: 0, hasActive: false, runs: 0, unclosed: 0, live: true };
  }
  var names = Object.keys(totals).sort(function(a, b){
    if(totals[a].live && !totals[b].live) return -1;
    if(totals[b].live && !totals[a].live) return 1;
    return totals[b].uptime - totals[a].uptime;
  });
  var htmlRows = names.length ? names.slice(0, 5).map(function(n){
    var t = totals[n];
    var sub = t.runs + " saved" + (t.unclosed ? " • " + t.unclosed + " no stop" : "")
      + (t.hasActive ? " • " + fmtMinutes(t.active) + " active" : "");
    return '<div class="host-row'+(t.live?' live':'')+'">'
      + '<div class="host-meta"><strong>'+esc(n)+(t.live?' • Now':'')+'</strong><small>'+esc(sub)+'</small></div>'
      + '<span class="host-time">'+(t.runs || t.live ? esc(fmtMinutes(t.uptime)) : "—")+'</span>'
      + '</div>';
  }).join("") : '<div class="empty-text">No sessions yet.</div>';
  if(els.memberList) els.memberList.innerHTML = htmlRows;
  if(els.webTopHosts) els.webTopHosts.innerHTML = names.length ? htmlRows : '<div class="empty-text">No sessions yet.</div>';
}

/* ---------- YouTube Studio Analytics Engine ---------- */
function getRangeSpec(r){
  var now = Date.now();
  if(r === "24h") return { label: "Last 24 hours", ms: 24 * 3600 * 1000, bucketMs: 3600 * 1000, count: 24, fmt: "hour" };
  if(r === "7d")  return { label: "Last 7 days",   ms: 7 * 86400 * 1000, bucketMs: 86400 * 1000, count: 7, fmt: "day" };
  if(r === "28d") return { label: "Last 28 days",  ms: 28 * 86400 * 1000, bucketMs: 86400 * 1000, count: 28, fmt: "day" };
  return { label: "Lifetime", ms: 0, bucketMs: 86400 * 1000, count: 0, fmt: "day", startMs: now };
}

function alignStart(ts, bucketMs){
  if(bucketMs >= 86400 * 1000){
    var d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  return Math.floor(ts / bucketMs) * bucketMs;
}

function buildBuckets(sessions, spec){
  var now = Date.now();
  var bucketMs = spec.bucketMs;
  var endStart = alignStart(now, bucketMs);
  var firstStart, count;
  if(spec.ms > 0){
    count = spec.count;
    firstStart = endStart - (count - 1) * bucketMs;
  } else {
    var minTs = endStart;
    sessions.forEach(function(s){
      if(s.startMs > 0 && s.startMs < minTs) minTs = s.startMs;
    });
    firstStart = alignStart(minTs, bucketMs);
    count = Math.max(7, Math.min(60, Math.round((endStart - firstStart) / bucketMs) + 1));
    if(count === 60) firstStart = endStart - 59 * bucketMs;
  }

  var buckets = [];
  for(var i = 0; i < count; i++){
    var t = firstStart + i * bucketMs;
    var dt = new Date(t);
    var lbl = spec.fmt === "hour"
      ? dt.toLocaleTimeString([], { hour: "numeric" })
      : dt.toLocaleDateString([], { month: "short", day: "numeric" });
    var longLbl = spec.fmt === "hour"
      ? dt.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : dt.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
    buckets.push({
      t: t, label: lbl, longLabel: longLbl,
      uptimeMin: 0, activeMin: 0, hasActive: false,
      peakPlayers: 0, hasPlayers: false,
      peakRamMb: 0, ramScope: "", cloudBytes: 0, runs: 0
    });
  }

  sessions.forEach(function(s){
    if(!s.countsInTotal || !s.startMs) return;
    var idx = Math.floor((s.startMs - firstStart) / bucketMs);
    if(idx < 0 || idx >= count) return;
    var b = buckets[idx];
    b.uptimeMin += s.uptimeMin;
    b.runs += 1;
    if(s.activeMin !== null){ b.activeMin += s.activeMin; b.hasActive = true; }
    if(s.peakPlayers !== null){
      b.hasPlayers = true;
      if(s.peakPlayers > b.peakPlayers) b.peakPlayers = s.peakPlayers;
    }
    if(s.peakRamMb > b.peakRamMb){ b.peakRamMb = s.peakRamMb; b.ramScope = s.ramScope; }
    if(s.cloudBytes !== null) b.cloudBytes += s.cloudBytes;
  });

  return buckets;
}

function updateTooltip(idx){
  if(!els.chartTooltip || !chartState) return;
  var buckets = chartState.buckets;
  if(idx < 0 || idx >= buckets.length){
    els.chartTooltip.hidden = true;
    return;
  }
  var b = buckets[idx];
  var parts = ['<strong>'+esc(b.longLabel)+'</strong>'];
  if(chartState.metric === "active"){
    parts.push('<span>Active: <b>'+(b.hasActive ? esc(fmtMinutes(b.activeMin)) : "—")+'</b></span>');
    parts.push('<span>ON: '+esc(fmtMinutes(b.uptimeMin))+'</span>');
  } else if(chartState.metric === "uptime"){
    parts.push('<span>Server ON: <b>'+esc(fmtMinutes(b.uptimeMin))+'</b></span>');
    parts.push('<span>Active: '+(b.hasActive ? esc(fmtMinutes(b.activeMin)) : "—")+'</span>');
  } else if(chartState.metric === "players"){
    parts.push('<span>Peak: <b>'+(b.hasPlayers ? b.peakPlayers : "—")+'</b></span>');
    parts.push('<span>Runs: '+b.runs+'</span>');
  } else {
    parts.push('<span>RAM: <b>'+(b.peakRamMb ? esc(fmtRam(b.peakRamMb)) + (b.ramScope==="bds"?" BDS":"") : "—")+'</b></span>');
    parts.push('<span>Sync: '+esc(fmtBytes(b.cloudBytes))+'</span>');
  }
  els.chartTooltip.innerHTML = parts.join(" ");
  els.chartTooltip.hidden = false;

  var x = chartState.coords[idx].x;
  var y = chartState.coords[idx].y;
  var line = els.studioChart.querySelector("#ytCrosshair");
  var dot = els.studioChart.querySelector("#ytFocusDot");
  if(line){ line.setAttribute("x1", x.toFixed(1)); line.setAttribute("x2", x.toFixed(1)); line.setAttribute("opacity", "1"); }
  if(dot){ dot.setAttribute("cx", x.toFixed(1)); dot.setAttribute("cy", y.toFixed(1)); dot.setAttribute("opacity", "1"); }
}

function renderStudioChart(buckets, metric, anyTelemetry){
  if(!els.studioChart) return;
  if(metric === "active" && !anyTelemetry){
    els.chartLegend.innerHTML = '<span class="leg-item"><span class="leg-swatch"></span>Active play</span><span class="leg-item"><span class="leg-swatch dash"></span>Server ON</span>';
  }
  if(metric === "active"){
    els.chartTitle.textContent = "Active playtime vs Server ON";
    els.chartLegend.innerHTML = '<span class="leg-item"><span class="leg-swatch"></span>Active play (players online)</span><span class="leg-item"><span class="leg-swatch dash"></span>Server ON</span>';
  } else if(metric === "uptime"){
    els.chartTitle.textContent = "Verified server uptime";
    els.chartLegend.innerHTML = '<span class="leg-item"><span class="leg-swatch"></span>Server ON</span><span class="leg-item"><span class="leg-swatch dash"></span>Active play</span>';
  } else if(metric === "players"){
    els.chartTitle.textContent = "Peak concurrent players";
    els.chartLegend.innerHTML = '<span class="leg-item"><span class="leg-swatch"></span>Peak online</span>';
  } else {
    els.chartTitle.textContent = "Peak RAM usage";
    els.chartLegend.innerHTML = '<span class="leg-item"><span class="leg-swatch"></span>Peak RAM (BDS preferred)</span>';
  }

  var vals = buckets.map(function(b){
    if(metric === "active") return b.activeMin;
    if(metric === "uptime") return b.uptimeMin;
    if(metric === "players") return b.peakPlayers;
    return b.peakRamMb;
  });
  var cmpVals = buckets.map(function(b){
    if(metric === "active") return b.uptimeMin;
    if(metric === "uptime") return b.activeMin;
    return 0;
  });
  var hasAnyVal = vals.some(function(v){ return v > 0; }) || cmpVals.some(function(v){ return v > 0; });

  if(!hasAnyVal){
    chartState = null;
    if(els.chartTooltip) els.chartTooltip.hidden = true;
    var emptyMsg = metric === "active"
      ? "No player-time logged in this range yet.<br>Install APK v3.0.1 — active play starts tracking automatically."
      : (metric === "players"
        ? "No concurrent player counts recorded in this range yet."
        : "No verified sessions recorded in this range yet.");
    els.studioChart.innerHTML = '<div class="chart-empty">' + emptyMsg + '</div>';
    return;
  }

  var W = 560, H = 198, PL = 44, PR = 14, PT = 14, PB = 28;
  var iw = W - PL - PR, ih = H - PT - PB;
  var maxV = Math.max.apply(null, vals.concat(cmpVals).concat([metric === "players" ? 2 : 1]));
  if(metric === "players") maxV = Math.ceil(maxV);
  var stepX = buckets.length > 1 ? iw / (buckets.length - 1) : 0;

  var coords = vals.map(function(v, i){
    var x = PL + (buckets.length > 1 ? i * stepX : iw / 2);
    var y = PT + ih - (v / maxV) * ih;
    return { x: x, y: y, v: v };
  });
  var cmpCoords = cmpVals.map(function(v, i){
    var x = PL + (buckets.length > 1 ? i * stepX : iw / 2);
    var y = PT + ih - (v / maxV) * ih;
    return { x: x, y: y, v: v };
  });

  function unitFmt(v){
    if(metric === "active" || metric === "uptime") return fmtShortMin(v);
    if(metric === "players") return String(Math.round(v));
    return v >= 1024 ? (v / 1024).toFixed(1) + "G" : Math.round(v) + "M";
  }

  var pathD = coords.map(function(c, i){ return (i===0?"M":"L") + c.x.toFixed(1) + "," + c.y.toFixed(1); }).join(" ");
  var areaD = pathD + " L" + coords[coords.length-1].x.toFixed(1) + "," + (PT+ih) + " L" + coords[0].x.toFixed(1) + "," + (PT+ih) + " Z";
  var cmpD = (metric === "active" || metric === "uptime")
    ? cmpCoords.map(function(c, i){ return (i===0?"M":"L") + c.x.toFixed(1) + "," + c.y.toFixed(1); }).join(" ")
    : "";

  var grid = [0, 0.5, 1].map(function(f){
    var y = PT + ih - f * ih;
    return '<line x1="'+PL+'" y1="'+y.toFixed(1)+'" x2="'+(W-PR)+'" y2="'+y.toFixed(1)+'" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3,4"/>'
      + '<text x="'+(PL-7)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end" fill="rgba(203,213,225,0.58)" font-size="10">'+esc(unitFmt(maxV*f))+'</text>';
  }).join("");

  var xIdxs = buckets.length <= 7
    ? buckets.map(function(_, i){ return i; })
    : [0, Math.floor((buckets.length-1)*0.33), Math.floor((buckets.length-1)*0.66), buckets.length-1];
  var xLabels = xIdxs.map(function(i){
    var c = coords[i];
    return '<text x="'+c.x.toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" fill="rgba(203,213,225,0.55)" font-size="10">'+esc(buckets[i].label)+'</text>';
  }).join("");

  var dots = coords.filter(function(c){ return c.v > 0; }).map(function(c){
    return '<circle cx="'+c.x.toFixed(1)+'" cy="'+c.y.toFixed(1)+'" r="3.2" fill="#7dd3fc" stroke="#090b10" stroke-width="1.3"/>';
  }).join("");

  els.studioChart.innerHTML =
    '<svg viewBox="0 0 '+W+' '+H+'">'
    + '<defs><linearGradient id="tvAreaGrad" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.30"/>'
    + '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01"/></linearGradient></defs>'
    + grid
    + (cmpD ? '<path d="'+cmpD+'" fill="none" stroke="rgba(148,163,184,0.68)" stroke-width="1.8" stroke-dasharray="4,4" stroke-linejoin="round"/>' : '')
    + '<path d="'+areaD+'" fill="url(#tvAreaGrad)"/>'
    + '<path d="'+pathD+'" fill="none" stroke="#7dd3fc" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'
    + dots
    + '<line id="ytCrosshair" x1="0" y1="'+PT+'" x2="0" y2="'+(PT+ih)+'" stroke="rgba(125,211,252,0.55)" stroke-width="1.2" opacity="0"/>'
    + '<circle id="ytFocusDot" cx="0" cy="0" r="5" fill="#7dd3fc" stroke="#ffffff" stroke-width="2" opacity="0"/>'
    + xLabels
    + '</svg>';

  chartState = { buckets: buckets, coords: coords, metric: metric, W: W, PL: PL, PR: PR, iw: iw };
  // Highlight latest non-zero bucket by default in tooltip so users immediately see real numbers
  var lastNonZero = -1;
  for(var k = coords.length - 1; k >= 0; k--){
    if(coords[k].v > 0 || cmpCoords[k].v > 0){ lastNonZero = k; break; }
  }
  updateTooltip(lastNonZero);
}

function bindChartScrub(){
  if(!els.studioChart) return;
  function handlePoint(clientX){
    if(!chartState) return;
    var svg = els.studioChart.querySelector("svg");
    if(!svg) return;
    var rect = svg.getBoundingClientRect();
    if(!rect.width) return;
    var vx = ((clientX - rect.left) / rect.width) * chartState.W;
    var best = 0, bestDist = Infinity;
    chartState.coords.forEach(function(c, i){
      var d = Math.abs(c.x - vx);
      if(d < bestDist){ bestDist = d; best = i; }
    });
    updateTooltip(best);
  }
  els.studioChart.addEventListener("pointermove", function(e){ handlePoint(e.clientX); });
  els.studioChart.addEventListener("pointerdown", function(e){ handlePoint(e.clientX); });
}

function renderAnalytics(unified){
  if(!els.kpiUptime) return;
  var spec = getRangeSpec(selectedRange);
  var now = Date.now();
  var cutoff = spec.ms > 0 ? now - spec.ms : 0;
  var prevCutoff = spec.ms > 0 ? cutoff - spec.ms : 0;

  var inRange = unified.filter(function(s){ return s.startMs >= cutoff; });
  var prevRange = spec.ms > 0 ? unified.filter(function(s){ return s.startMs >= prevCutoff && s.startMs < cutoff; }) : [];

  var savedRuns = 0, unclosedRuns = 0;
  var totalUptime = 0, totalActive = 0, hasAnyActive = false;
  var totalPlayerMin = 0, peakPlayers = 0, hasAnyPlayers = false;
  var peakRam = 0, peakRamScope = "", totalSyncBytes = 0, hasAnySync = false;
  var prevUptime = 0, prevActive = 0;
  var byHost = {};
  var byPlayer = {};

  inRange.forEach(function(s){
    if(!s.countsInTotal){
      unclosedRuns += 1;
      return;
    }
    savedRuns += 1;
    totalUptime += s.uptimeMin;
    if(s.activeMin !== null){ totalActive += s.activeMin; hasAnyActive = true; }
    if(s.playerMinTotal !== null) totalPlayerMin += s.playerMinTotal;
    if(s.peakPlayers !== null){
      hasAnyPlayers = true;
      if(s.peakPlayers > peakPlayers) peakPlayers = s.peakPlayers;
    }
    if(s.peakRamMb > 0){
      if(s.ramScope === "bds" && peakRamScope !== "bds"){
        peakRam = s.peakRamMb; peakRamScope = "bds";
      } else if(s.ramScope === peakRamScope && s.peakRamMb > peakRam){
        peakRam = s.peakRamMb;
      } else if(!peakRamScope && s.peakRamMb > peakRam){
        peakRam = s.peakRamMb; peakRamScope = s.ramScope;
      }
    }
    if(s.cloudBytes !== null){ totalSyncBytes += s.cloudBytes; hasAnySync = true; }

    var h = byHost[s.host_name] || (byHost[s.host_name] = {
      uptime: 0, active: 0, hasActive: false, runs: 0, unclosed: 0,
      peakRam: 0, ramScope: "", syncBytes: 0, hasSync: false
    });
    h.uptime += s.uptimeMin; h.runs += 1;
    if(s.activeMin !== null){ h.active += s.activeMin; h.hasActive = true; }
    if(s.peakRamMb > h.peakRam){ h.peakRam = s.peakRamMb; h.ramScope = s.ramScope; }
    if(s.cloudBytes !== null){ h.syncBytes += s.cloudBytes; h.hasSync = true; }

    if(s.players){
      Object.keys(s.players).forEach(function(pn){
        var sec = Number(s.players[pn]) || 0;
        if(sec <= 0) return;
        if(!byPlayer[pn]) byPlayer[pn] = { sec: 0, sessions: 0 };
        byPlayer[pn].sec += sec;
        byPlayer[pn].sessions += 1;
      });
    }
  });
  inRange.forEach(function(s){
    if(!s.countsInTotal && s.host_name){
      var h = byHost[s.host_name] || (byHost[s.host_name] = {
        uptime: 0, active: 0, hasActive: false, runs: 0, unclosed: 0,
        peakRam: 0, ramScope: "", syncBytes: 0, hasSync: false
      });
      h.unclosed += 1;
    }
  });
  prevRange.forEach(function(s){
    if(!s.countsInTotal) return;
    prevUptime += s.uptimeMin;
    if(s.activeMin !== null) prevActive += s.activeMin;
  });

  if(els.studioRangeSub) els.studioRangeSub.textContent = spec.label + " • Real server & player logs";
  if(els.telemetryScopePill){
    els.telemetryScopePill.textContent = hasAnyActive ? "Full telemetry" : "Basic logs";
    els.telemetryScopePill.className = "mini-pill" + (hasAnyActive ? " ready" : "");
  }
  if(els.legacyNotice){
    if(unclosedRuns > 0){
      els.legacyNotice.hidden = false;
      els.legacyNotice.textContent = unclosedRuns + " older session" + (unclosedRuns===1?"":"s") + " had no stop log (before APK v3.0.1) and are excluded from totals so uptime is never inflated.";
    } else {
      els.legacyNotice.hidden = true;
    }
  }

  // 4-Tab KPI readouts
  var effPct = (hasAnyActive && totalUptime > 0) ? Math.round((totalActive / totalUptime) * 100) : null;
  els.kpiActive.textContent = hasAnyActive ? fmtMinutes(totalActive) : "—";
  els.kpiActiveSub.textContent = effPct !== null ? (effPct + "% of uptime") : "Starts on APK v3.0.1";

  els.kpiUptime.textContent = fmtMinutes(totalUptime);
  els.kpiUptimeSub.textContent = savedRuns + " saved" + (savedRuns > 0 ? " • avg " + fmtMinutes(totalUptime / savedRuns) : "");

  els.kpiPlayers.textContent = hasAnyPlayers ? String(peakPlayers) : "—";
  els.kpiPlayersSub.textContent = hasAnyPlayers ? (fmtMinutes(totalPlayerMin) + " total") : "Starts on APK v3.0.1";

  els.kpiRam.textContent = peakRam ? fmtRam(peakRam) : "—";
  els.kpiRamSub.textContent = (peakRamScope === "bds" ? "BDS only • " : (peakRamScope === "phone" ? "Phone • " : ""))
    + (hasAnySync ? (fmtBytes(totalSyncBytes) + " sync") : "No sync bytes yet");

  // Period-over-period delta pill (YouTube Studio style)
  if(els.chartDelta){
    var curRef = selectedMetric === "active" ? totalActive : (selectedMetric === "uptime" ? totalUptime : 0);
    var prevRef = selectedMetric === "active" ? prevActive : (selectedMetric === "uptime" ? prevUptime : 0);
    if(prevRef > 0 && curRef >= 0){
      var pctDelta = Math.round(((curRef - prevRef) / prevRef) * 100);
      els.chartDelta.hidden = false;
      els.chartDelta.textContent = (pctDelta >= 0 ? "▲ +" : "▼ ") + pctDelta + "% vs prev";
      els.chartDelta.className = "delta-pill " + (pctDelta >= 0 ? "up" : "down");
    } else {
      els.chartDelta.hidden = true;
    }
  }

  var buckets = buildBuckets(inRange, spec);
  renderStudioChart(buckets, selectedMetric, hasAnyActive);

  // Realtime panel
  var host = currentHost();
  var liveNow = !!(host && !isStale());
  var onlineNow = liveNow && cloud.status && cloud.status.players_online != null ? (Number(cloud.status.players_online) || 0) : 0;
  var pNames = liveNow ? parsePlayerNames() : [];
  if(els.rtPulseDot) els.rtPulseDot.className = "rt-dot" + (liveNow ? " live" : "");
  if(els.rtStatusSub) els.rtStatusSub.textContent = liveNow ? ("Live on " + host + " • Updating every 4s") : "Server currently offline";
  if(els.rtPlayersNow) els.rtPlayersNow.textContent = String(onlineNow);
  if(els.rtPlayersStrip){
    els.rtPlayersStrip.hidden = pNames.length === 0;
    els.rtPlayersStrip.innerHTML = pNames.map(function(n){ return '<span class="chip">'+esc(n)+'</span>'; }).join("");
  }
  if(hasAnyActive && totalUptime > 0){
    var aPct = Math.min(100, Math.round((totalActive / totalUptime) * 100));
    var idleMin = Math.max(0, totalUptime - totalActive);
    els.effActiveLbl.textContent = "Active play: " + fmtMinutes(totalActive) + " (" + aPct + "%)";
    els.effIdleLbl.textContent = "Idle wait: " + fmtMinutes(idleMin) + " (" + (100 - aPct) + "%)";
    els.effActiveFill.style.width = aPct + "%";
    els.effIdleFill.style.width = (100 - aPct) + "%";
  } else {
    els.effActiveLbl.textContent = "Active play: awaiting v3.0.1";
    els.effIdleLbl.textContent = "Verified uptime: " + fmtMinutes(totalUptime);
    els.effActiveFill.style.width = "0%";
    els.effIdleFill.style.width = totalUptime > 0 ? "100%" : "0%";
  }

  // Last 60m sparkline from telemetry timeline points
  var allPts = [];
  unified.forEach(function(s){
    (s.timeline || []).forEach(function(p){ if(p && p.t) allPts.push(p); });
  });
  var sixtyCutoff = Date.now() - 60 * 60 * 1000;
  var recentPts = allPts.filter(function(p){ return p.t >= sixtyCutoff; }).sort(function(a, b){ return a.t - b.t; });
  var maxOnline = Math.max(1, Number((cloud.rules && cloud.rules.max_players) || 5));
  var sparkBars = [];
  for(var bi = 0; bi < 24; bi++){
    var bStart = sixtyCutoff + bi * (60 * 60 * 1000 / 24);
    var bEnd = bStart + (60 * 60 * 1000 / 24);
    var peak = 0, seen = false;
    recentPts.forEach(function(p){
      if(p.t >= bStart && p.t < bEnd){ seen = true; if((p.o || 0) > peak) peak = p.o || 0; }
    });
    var hPct = seen && peak > 0 ? Math.max(18, Math.round((peak / maxOnline) * 100)) : 8;
    sparkBars.push('<div class="spark-bar'+(seen && peak > 0 ? " on" : "")+'" style="height:'+hPct+'%" title="'+(seen ? peak + " online" : "0")+'"></div>');
  }
  if(els.rtSparkline) els.rtSparkline.innerHTML = sparkBars.join("");

  // Host Efficiency Leaderboard
  var hosts = Object.keys(byHost).sort(function(a, b){ return byHost[b].uptime - byHost[a].uptime; });
  var maxUp = hosts.length ? Math.max(1, byHost[hosts[0]].uptime) : 1;
  if(els.analyticsBars){
    els.analyticsBars.innerHTML = hosts.length ? hosts.map(function(n, idx){
      var h = byHost[n];
      var upPct = h.uptime > 0 ? Math.max(4, Math.round((h.uptime / maxUp) * 100)) : 0;
      var actPct = h.hasActive && h.uptime > 0 ? Math.max(2, Math.round((h.active / maxUp) * 100)) : 0;
      var ratioTxt = h.hasActive && h.uptime > 0 ? (Math.round((h.active / h.uptime) * 100) + "% active") : "Active: pre-v3.0.1";
      var ramTxt = h.peakRam ? (fmtRam(h.peakRam) + (h.ramScope==="bds"?" BDS":" phone")) : "—";
      var syncTxt = h.hasSync ? fmtBytes(h.syncBytes) : "—";
      return '<div class="bar-row">'
        + '<div class="bar-top">'
        + '<div class="bar-name-wrap"><span class="rank-badge">#'+(idx+1)+'</span><strong>'+esc(n)+'</strong></div>'
        + '<span>'+(h.runs ? esc(fmtMinutes(h.uptime)) : "—")+'</span>'
        + '</div>'
        + '<div class="bar-track">'
        + '<div class="bar-fill" style="width:'+upPct+'%"></div>'
        + (actPct > 0 ? '<div class="bar-fill active" style="width:'+actPct+'%"></div>' : '')
        + '</div>'
        + '<div class="bar-sub">'
        + '<span>'+esc(ratioTxt)+' • '+h.runs+' saved'+(h.unclosed?' / '+h.unclosed+' no stop':'')+'</span>'
        + '<span>RAM: '+esc(ramTxt)+' • Sync: '+esc(syncTxt)+'</span>'
        + '</div>'
        + '</div>';
    }).join("") : '<div class="empty-text">No sessions in this range yet.</div>';
  }

  // Player Playtime Leaderboard
  if(els.playerLeaderboard){
    var pList = Object.keys(byPlayer).sort(function(a, b){ return byPlayer[b].sec - byPlayer[a].sec; });
    var maxPSec = pList.length ? Math.max(1, byPlayer[pList[0]].sec) : 1;
    var totPSec = pList.reduce(function(acc, k){ return acc + byPlayer[k].sec; }, 0) || 1;
    els.playerLeaderboard.innerHTML = pList.length ? pList.map(function(pn, idx){
      var p = byPlayer[pn];
      var wPct = Math.max(5, Math.round((p.sec / maxPSec) * 100));
      var sharePct = Math.round((p.sec / totPSec) * 100);
      return '<div class="bar-row">'
        + '<div class="bar-top">'
        + '<div class="bar-name-wrap"><span class="rank-badge">#'+(idx+1)+'</span><strong>'+esc(pn)+'</strong></div>'
        + '<span>'+esc(fmtMinutes(p.sec / 60))+'</span>'
        + '</div>'
        + '<div class="bar-track"><div class="bar-fill active" style="width:'+wPct+'%"></div></div>'
        + '<div class="bar-sub"><span>'+sharePct+'% of player-time</span><span>'+p.sessions+' session'+(p.sessions===1?'':'s')+'</span></div>'
        + '</div>';
    }).join("") : '<div class="empty-text">Per-player playtime starts automatically as soon as someone joins on APK v3.0.1.</div>';
  }
}

/* ---------- Full Database ---------- */
function renderDatabase(unified){
  if(!els.dbTableBody) return;
  var q = (els.dbSearch && els.dbSearch.value || "").trim().toLowerCase();
  var rows = unified.filter(function(s){
    if(q && s.host_name.toLowerCase().indexOf(q) === -1) return false;
    if(selectedDbFilter === "saved" && !s.countsInTotal) return false;
    if(selectedDbFilter === "unclosed" && s.countsInTotal) return false;
    return true;
  });
  if(els.dbCountPill) els.dbCountPill.textContent = rows.length + " rows";
  els.dbTableBody.innerHTML = rows.length ? rows.map(function(s){
    var stBadge = s.state === "live" ? '<span class="st-badge live"><span class="db-live-dot"></span>Live</span>'
      : (s.state === "saved" ? '<span class="st-badge saved">Saved</span>'
      : (s.state === "auto_stopped" ? '<span class="st-badge saved">Auto-stop</span>'
      : (s.state === "interrupted" ? '<span class="st-badge warn">Partial</span>'
      : (s.state === "error" ? '<span class="st-badge warn">Error</span>'
      : '<span class="st-badge warn">No stop</span>'))));
    return '<tr>'
      + '<td><strong>'+esc(s.host_name)+'</strong></td>'
      + '<td>'+esc(fmtAgo(s.started_at))+'</td>'
      + '<td>'+stBadge+'</td>'
      + '<td>'+(s.activeMin !== null ? esc(fmtMinutes(s.activeMin)) : "—")+'</td>'
      + '<td>'+(s.countsInTotal ? esc(fmtMinutes(s.uptimeMin)) : "—")+'</td>'
      + '<td>'+(s.peakRamMb > 0 ? esc(fmtRam(s.peakRamMb)) + (s.ramScope==="bds"?"":"*") : "—")+'</td>'
      + '<td>'+(s.cloudBytes !== null ? esc(fmtBytes(s.cloudBytes)) : "—")+'</td>'
      + '</tr>';
  }).join("") : '<tr><td colspan="7" class="empty-text">No matching sessions.</td></tr>';
}

/* ---------- Rules & Engine ---------- */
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

function getRealInstalledApkCode(){
  if(engine && typeof engine.apkVersionCode === "number" && engine.apkVersionCode > 0){
    return engine.apkVersionCode;
  }
  return installedApkCode;
}
function evaluateUpdateBanner(){
  if(!els.updateBanner) return;
  var v = latestVersionInfo;
  if(!v) return;
  if(els.appVersionTag && v.webVersion) els.appVersionTag.textContent = "v" + v.webVersion;
  if(els.drawerVerTag && v.webVersion) els.drawerVerTag.textContent = "v" + v.webVersion;
  if(els.webApkVer && v.apkVersion) els.webApkVer.textContent = "v" + v.apkVersion;
  if(els.downloadWrap && isNativeApp) els.downloadWrap.style.display = "none";

  var realCode = getRealInstalledApkCode();
  var latestCode = Number(v.apkVersionCode) || 0;
  if(isNativeApp && latestCode > 0 && realCode > 0 && latestCode > realCode){
    els.updateBanner.hidden = false;
    var curLbl = engine.apkVersionName ? ("v" + engine.apkVersionName + " → ") : "";
    els.updateBannerText.textContent = "Update available (" + curLbl + "v" + (v.apkVersion || latestCode) + ")";
    if(v.apkUrl) els.updateBannerLink.href = v.apkUrl;
  } else {
    els.updateBanner.hidden = true;
    stopUpdatePoll();
    resetUpdateBtn();
    if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
  }
}

function renderEngine(){
  if(!enginePlugin) return;
  if(els.navSettingsBtn) els.navSettingsBtn.hidden = false;

  var ready = phoneEngineReady();
  var realCode = getRealInstalledApkCode();
  var apkLabel = engine.apkVersionName ? ("v" + engine.apkVersionName)
    : (realCode >= 16 ? "v3.0.5"
    : (realCode === 15 ? "v3.0.4"
    : (realCode === 14 ? "v3.0.3"
    : (realCode === 13 ? "v3.0.2"
    : (realCode === 12 ? "v3.0.1"
    : (realCode === 11 ? "v3.0.0"
    : (realCode === 10 ? "v2.0.7 (old)"
    : (realCode === 9 ? "v2.0.6 (old)"
    : (realCode === 8 ? "v2.0.5 (old)"
    : (realCode === 7 ? "v2.0.4 (old)"
    : (realCode === 6 ? "v2.0.3 (old)" : "web")))))))))));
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

  // Play Store-style permissions checklist (shown on APK v3.0.2+)
  if(els.permChecklist){
    var hasPermInfo = (typeof engine.canInstallPackages === "boolean");
    els.permChecklist.hidden = !hasPermInfo;
    if(hasPermInfo){
      function markPerm(iconEl, btnEl, ok){
        if(!iconEl || !btnEl) return;
        iconEl.className = "step-dot" + (ok ? " done" : "");
        iconEl.textContent = ok ? "✓" : "!";
        btnEl.textContent = ok ? "Allowed" : "Allow";
        btnEl.className = "step-btn" + (ok ? " done" : "");
        btnEl.disabled = !!ok;
      }
      markPerm(els.permNotifIcon, els.permNotifBtn, !!engine.hasNotificationPermission);
      markPerm(els.permBatIcon, els.permBatBtn, !!engine.ignoringBatteryOpt);
      markPerm(els.permInstIcon, els.permInstBtn, !!engine.canInstallPackages);
    }
  }
  evaluateUpdateBanner();
}

function renderAll(){
  var unified = buildUnifiedSessions();
  renderStatus();
  renderMembers(unified);
  if(activePage === "analytics") renderAnalytics(unified);
  if(activePage === "database") renderDatabase(unified);
  if(activePage === "rules") renderRules();
  renderEngine();
}

function maybeAutoHandoff(){
  // Auto-handoff is strictly OPT-IN (OFF by default) and NEVER runs on website browsers.
  if(!isNativeApp || !enginePlugin) return;
  if(!els.standbyToggle || !els.standbyToggle.checked) return;
  if(!cloud.ok || !phoneEngineReady() || engine.running) return;
  var host = currentHost();
  if(host && !isStale()){
    if(standbyPendingTimer){ clearTimeout(standbyPendingTimer); standbyPendingTimer = null; }
    return;
  }
  if(standbyPendingTimer) return;
  var delay = 3000 + Math.floor(Math.random() * 7000);
  setMsg("Standby ON — taking over in " + Math.round(delay/1000) + "s...");
  standbyPendingTimer = setTimeout(function(){
    standbyPendingTimer = null;
    if(!isNativeApp || !els.standbyToggle.checked || engine.running) return;
    if(currentHost() && !isStale()) return;
    var name = (els.engHostName && els.engHostName.value.trim()) || engine.hostName || "AndroidHost";
    enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN}).then(refreshEngine).catch(function(){});
  }, delay);
}

/* ---------- Events ---------- */
if(els.mainBtn) els.mainBtn.addEventListener("click", function(){
  var host = currentHost();
  var live = !!(host && !isStale());

  // Only the device that started the server can stop it!
  if(enginePlugin && engine.running && (engine.state === "hosting" || engine.state === "starting")){
    els.mainBtn.disabled = true;
    setMsg("Stopping server...");
    enginePlugin.stopHost().then(refreshEngine).catch(function(e){ setMsg(e.message, true); });
    return;
  }
  if(live){
    setMsg(host + " has started the server. Only " + host + " can stop it first.", true);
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
  setMsg("Open ToxicVein Host on Android to start the server.");
});

if(els.copyAddrBtn) els.copyAddrBtn.addEventListener("click", function(){
  copyTextSafe(DEFAULT_HOST, "Copied: " + DEFAULT_HOST + " (Port " + DEFAULT_PORT + ")");
});
if(els.webCopyAddrBtn) els.webCopyAddrBtn.addEventListener("click", function(){
  copyTextSafe(DEFAULT_HOST, "Copied: " + DEFAULT_HOST + " (Port " + DEFAULT_PORT + ")");
});

Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(btn){
  btn.addEventListener("click", function(){
    selectedRange = btn.getAttribute("data-range") || "24h";
    Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(b){ b.classList.toggle("active", b === btn); });
    renderAnalytics(buildUnifiedSessions());
  });
});
Array.prototype.forEach.call(document.querySelectorAll(".yt-tab"), function(btn){
  btn.addEventListener("click", function(){
    selectedMetric = btn.getAttribute("data-metric") || "active";
    Array.prototype.forEach.call(document.querySelectorAll(".yt-tab"), function(b){ b.classList.toggle("active", b === btn); });
    renderAnalytics(buildUnifiedSessions());
  });
});
Array.prototype.forEach.call(document.querySelectorAll(".db-filter"), function(btn){
  btn.addEventListener("click", function(){
    selectedDbFilter = btn.getAttribute("data-filter") || "all";
    Array.prototype.forEach.call(document.querySelectorAll(".db-filter"), function(b){ b.classList.toggle("active", b === btn); });
    renderDatabase(buildUnifiedSessions());
  });
});
if(els.dbSearch) els.dbSearch.addEventListener("input", function(){ renderDatabase(buildUnifiedSessions()); });
if(els.copyLogBtn) els.copyLogBtn.addEventListener("click", function(){ copyTextSafe((els.engLog && els.engLog.textContent) || "No logs yet.", "Log copied!"); });

if(els.standbyToggle){
  try {
    // Fresh key v2 so EVERY device resets to OFF by default (no surprise auto-start!)
    var sv = localStorage.getItem("tv_standby_v2");
    els.standbyToggle.checked = (sv === "1");
  } catch(e){ els.standbyToggle.checked = false; }
  els.standbyToggle.addEventListener("change", function(){
    try { localStorage.setItem("tv_standby_v2", els.standbyToggle.checked ? "1" : "0"); } catch(e){}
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
  if(els.permNotifBtn) els.permNotifBtn.addEventListener("click", function(){
    if(enginePlugin.requestNotificationPermission) enginePlugin.requestNotificationPermission().then(function(){ setTimeout(refreshEngine, 800); }).catch(function(){});
  });
  if(els.permBatBtn) els.permBatBtn.addEventListener("click", function(){
    if(enginePlugin.requestBatteryExemption) enginePlugin.requestBatteryExemption().then(function(){ setTimeout(refreshEngine, 800); }).catch(function(){});
  });
  if(els.permInstBtn) els.permInstBtn.addEventListener("click", function(){
    if(enginePlugin.requestInstallPermission) enginePlugin.requestInstallPermission().then(function(){ setTimeout(refreshEngine, 800); }).catch(function(){});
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
function startSelfUpdate(url){
  if(!enginePlugin || typeof enginePlugin.downloadAndInstallUpdate !== "function") return;
  if(els.updateBannerLink.classList.contains("busy")) return;
  els.updateBannerLink.textContent = "Checking...";
  els.updateBannerLink.classList.add("busy");
  if(els.updateProgressWrap) els.updateProgressWrap.hidden = false;
  enginePlugin.downloadAndInstallUpdate({url: url}).then(function(res){
    if(res && res.status === "need_permission"){
      pendingAutoUpdateUrl = url;
      resetUpdateBtn();
      if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
      if(els.updateBannerText) els.updateBannerText.textContent = "Allow 'Install unknown apps' — update resumes automatically";
      setMsg("Turn on 'Allow from this source' and come back.");
      return;
    }
    pendingAutoUpdateUrl = "";
    pollSelfUpdate();
  }).catch(function(err){
    pendingAutoUpdateUrl = "";
    resetUpdateBtn();
    setMsg((err && err.message) || "Update failed.", true);
  });
}
if(els.updateBannerLink){
  els.updateBannerLink.addEventListener("click", function(e){
    e.preventDefault();
    var url = els.updateBannerLink.href || "https://scropm7.vercel.app/ToxicVeinHost.apk";
    if(enginePlugin && typeof enginePlugin.downloadAndInstallUpdate === "function" && getRealInstalledApkCode() >= 6){
      startSelfUpdate(url);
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
    if(pendingAutoUpdateUrl && engine.canInstallPackages){
      var u = pendingAutoUpdateUrl;
      pendingAutoUpdateUrl = "";
      startSelfUpdate(u);
    }
    renderAll();
  }).catch(function(){});
}
function sync(){
  // Live Sync Progress + Timer / ETA bar while stopping (and brief "Sync done ✓" after!)
  if(els.syncProgressBox){
    var isStopping = !!(engine.running && engine.state === "stopping");
    var isDone = (!engine.running && engine.syncStage === "done" && stopStartedAt > 0);
    if(isStopping){
      if(!stopStartedAt) stopStartedAt = Date.now();
      if(syncDoneTimer){ clearTimeout(syncDoneTimer); syncDoneTimer = null; }
      if(!fastPollTimer){
        fastPollTimer = setInterval(refreshEngine, 700);
      }
      var pct = Math.max(0, Math.min(100, Number(engine.syncPct) || 0));
      var stage = engine.syncStage || "saving";
      var stageTxt = stage === "uploading" ? ("Uploading world... " + pct + "%")
        : (stage === "packing" ? "Compressing world..."
        : (stage === "backup" ? "Saving cloud backup..."
        : "Flushing world chunks..."));
      var elapsed = Math.max(0, Math.round((Date.now() - stopStartedAt) / 1000));
      var eta = (typeof engine.syncEtaSec === "number" && engine.syncEtaSec > 0)
        ? ("~" + engine.syncEtaSec + "s left")
        : (elapsed + "s elapsed");
      var subTxt = (engine.syncTotalMb > 0)
        ? (engine.syncDoneMb + " / " + engine.syncTotalMb + " MB • Single upload + instant backup")
        : (elapsed + "s elapsed • Please keep app open until Sync done");
      els.syncProgressBox.hidden = false;
      els.syncProgressBox.className = "sync-box";
      if(els.syncLabel) els.syncLabel.textContent = stageTxt;
      if(els.syncEtaPill) els.syncEtaPill.textContent = eta;
      if(els.syncBarFill) els.syncBarFill.style.width = pct + "%";
      if(els.syncSub) els.syncSub.textContent = subTxt;
    } else if(isDone){
      if(fastPollTimer){ clearInterval(fastPollTimer); fastPollTimer = null; }
      els.syncProgressBox.hidden = false;
      els.syncProgressBox.className = "sync-box done";
      if(els.syncLabel) els.syncLabel.textContent = "Sync done ✓";
      if(els.syncEtaPill) els.syncEtaPill.textContent = "100%";
      if(els.syncBarFill) els.syncBarFill.style.width = "100%";
      if(els.syncSub) els.syncSub.textContent = engine.message || "World saved safely to cloud.";
      if(!syncDoneTimer){
        syncDoneTimer = setTimeout(function(){
          stopStartedAt = 0;
          syncDoneTimer = null;
          if(els.syncProgressBox) els.syncProgressBox.hidden = true;
        }, 4500);
      }
    } else {
      if(fastPollTimer){ clearInterval(fastPollTimer); fastPollTimer = null; }
      els.syncProgressBox.hidden = true;
    }
  }

  if(!cloudOn){ renderAll(); return Promise.resolve(); }
  var needTel = (Date.now() - lastTelemetryFetch >= 12000);
  var reqs = [
    sbGet("tv_status?id=eq.1&select=*"),
    sbGet("tv_rules?id=eq.1&select=*"),
    sbGet("tv_sessions?select=id,host_name,started_at,ended_at,duration_min,peak_ram_mb&order=started_at.desc&limit=500")
  ];
  if(needTel){
    lastTelemetryFetch = Date.now();
    reqs.push(fetchTelemetry());
  }
  return Promise.all(reqs).then(function(res){
    cloud.status = (res[0] && res[0][0]) || null;
    cloud.rules = (res[1] && res[1][0]) || null;
    cloud.sessions = res[2] || [];
    if(res.length > 3 && res[3]) cloud.telemetry = res[3];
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
      latestVersionInfo = v;
      evaluateUpdateBanner();
    }).catch(function(){});
}

bindChartScrub();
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
