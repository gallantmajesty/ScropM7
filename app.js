(function(){
"use strict";

var DEFAULT_JOIN = "analyzing-demographic.tun.ply.gg:19132";
var cfg = window.TV_CONFIG || {};
var cloudOn = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
var POLL_MS = 4000;
var STALE_MS = 90000;

var cloud = {
  ok:false, lastSync:null, error:"",
  status:null, rules:null, sessions:[]
};

var apkUaMatch = (navigator.userAgent || "").match(/ToxicVeinAPK\/(\d+)/);
var installedApkCode = apkUaMatch ? parseInt(apkUaMatch[1], 10) : 0;
var isNativeApp = installedApkCode > 0 || !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());

var DEFAULT_HOST_ONLY = "analyzing-demographic.tun.ply.gg";
var els = {};
["modeBadge","syncBadge","statusDot","statusText","statusMeta","joinAddress","playersOnline","ramUsed",
 "playerNames","startBtn","stopBtn","copyAddrBtn","actionMsg","memberList",
 "downloadWrap","appVersionTag","updateBanner","updateBannerText","updateBannerLink",
 "engineCard","engineBadge","engineMsg","engRuntimePill","engPlayitPill","engRclonePill",
 "engHostName","engInstallBtn","engImportPlayitBtn","engImportRcloneBtn","engStartBtn","engStopBtn","engLog"
].forEach(function(id){ els[id] = document.getElementById(id); });
var enginePlugin = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ToxicVeinEngine) || null;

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
function fmtDateTime(d){
  if(!d) return "Never";
  var dt = new Date(d);
  if(isNaN(dt.getTime())) return "Never";
  return dt.toLocaleString();
}
function fmtRam(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "—";
  if(mb >= 1024) return (mb/1024).toFixed(2)+" GB";
  return Math.round(mb)+" MB";
}
function agoText(t){
  if(!t) return "—";
  var s = Math.max(0, Math.round((Date.now()-t)/1000));
  if(s < 5) return "now";
  if(s < 60) return s+"s ago";
  return Math.round(s/60)+"m ago";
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
    if(!r.ok) throw new Error("Database read failed ("+r.status+")");
    return r.json();
  });
}
function sbInsert(table, body){
  return fetch(sbUrl(table), {
    method:"POST",
    headers: sbHeaders({"Prefer":"return=minimal"}),
    body: JSON.stringify(body)
  }).then(function(r){ if(!r.ok) throw new Error("Database write failed ("+r.status+")"); return true; });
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
function parsePlayerNames(st){
  if(!st) return [];
  var raw = st.players_list;
  if(Array.isArray(raw)) return raw.filter(Boolean).map(String);
  if(typeof raw === "string" && raw.trim()){
    return raw.split(",").map(function(x){ return x.trim(); }).filter(Boolean);
  }
  return [];
}
function getActiveJoinAddress(){
  var st = cloud.status;
  return (st && st.join_address) ? st.join_address : DEFAULT_JOIN;
}

/* ---------- rendering ---------- */

function renderPlayers(host, onlineCount){
  if(!els.playerNames) return;
  if(!host){
    els.playerNames.innerHTML = '<span class="chip muted-chip">No players online</span>';
    return;
  }
  var names = parsePlayerNames(cloud.status);
  if(names.length){
    els.playerNames.innerHTML = names.map(function(n){
      return '<span class="chip live-chip">'+esc(n)+'</span>';
    }).join("");
    return;
  }
  if(onlineCount > 0){
    els.playerNames.innerHTML = '<span class="chip muted-chip">'+esc(onlineCount)+' online (names syncing...)</span>';
  } else {
    els.playerNames.innerHTML = '<span class="chip muted-chip">No players online</span>';
  }
}

function renderStatus(){
  var st = cloud.status;
  var ru = cloud.rules;
  var host = currentHost();
  var stale = isStale();
  var maxPlayers = ru ? ru.max_players : 5;
  var onlineCount = host && st && st.players_online != null ? Number(st.players_online) || 0 : 0;

  els.modeBadge.textContent = cloudOn ? (cloud.ok ? "LIVE • CLOUD ON" : "CLOUD OFFLINE") : "NO DATABASE CONFIG";
  els.syncBadge.textContent = !cloudOn ? "Sync: off"
    : (cloud.ok ? "Sync: "+agoText(cloud.lastSync) : "Sync: failed");

  els.statusDot.className = "dot" + (!host ? " off" : (stale ? " warn" : " on"));

  if(!cloudOn){
    els.statusText.textContent = "No database connected";
    els.statusMeta.textContent = "Add Supabase URL and publishable key in config.js.";
  } else if(!cloud.ok){
    els.statusText.textContent = "Cannot reach cloud database";
    els.statusMeta.textContent = cloud.error || "Retrying every few seconds.";
  } else if(host && stale){
    els.statusText.textContent = host+" may have disconnected";
    els.statusMeta.textContent = "Last heartbeat: "+fmtDateTime(st.heartbeat_at)+". The host lock will free after 90 seconds without heartbeat.";
  } else if(host){
    els.statusText.textContent = host+" is hosting ToxicVein";
    els.statusMeta.textContent = "Started "+fmtDateTime(st.started_at)+". Copy the address below to join.";
  } else {
    els.statusText.textContent = "Offline. No one is hosting.";
    els.statusMeta.textContent = "Press Start hosting to wake the active host device.";
  }

  els.joinAddress.textContent = getActiveJoinAddress();
  els.playersOnline.textContent = onlineCount + " / " + maxPlayers;
  els.ramUsed.textContent = host ? fmtRam(st.ram_mb) : "—";
  renderPlayers(host, onlineCount);

  els.startBtn.disabled = !cloudOn || !cloud.ok || (!!host && !stale);
  els.stopBtn.disabled = !cloudOn || !cloud.ok || !host;
}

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

function renderMembers(){
  var host = currentHost();
  var totals = {};
  var last = {};
  var sessionsCount = {};

  (cloud.sessions || []).forEach(function(s){
    if(!s || !s.host_name) return;
    var name = String(s.host_name);
    totals[name] = (totals[name] || 0) + sessionMinutes(s, host);
    sessionsCount[name] = (sessionsCount[name] || 0) + 1;
    var t = s.ended_at || s.started_at;
    if(t && (!last[name] || new Date(t) > new Date(last[name]))) last[name] = t;
  });

  // Include current live host even if its session row hasn't synced yet
  if(host && totals[host] == null){
    totals[host] = 0;
    sessionsCount[host] = 1;
    last[host] = cloud.status && cloud.status.started_at ? cloud.status.started_at : new Date().toISOString();
  }

  var names = Object.keys(totals).sort(function(a, b){
    if(a === host && b !== host) return -1;
    if(b === host && a !== host) return 1;
    return (totals[b] || 0) - (totals[a] || 0);
  });

  if(!names.length){
    els.memberList.innerHTML = '<div class="member empty-member"><div class="meta">No hosting sessions yet. Contributor names and time appear here automatically in real time when someone hosts.</div></div>';
    return;
  }

  els.memberList.innerHTML = names.map(function(name){
    var live = host === name;
    var mins = totals[name] || 0;
    var count = sessionsCount[name] || 0;
    var lastText = last[name] ? fmtDateTime(last[name]) : "Now";
    var right = live ? ("Hosting now • RAM "+fmtRam(cloud.status && cloud.status.ram_mb)) : (count+" session"+(count===1?"":"s"));
    return '<div class="member'+(live?' live':'')+'">'
      + '<div><strong>'+esc(name)+'</strong>'
      + (live ? ' <span class="tag live-tag">HOSTING NOW</span>' : '')
      + '<div class="meta">Total hosted: '+esc(fmtMinutes(mins))+' • Last hosted: '+esc(lastText)+'</div></div>'
      + '<div class="meta">'+esc(right)+'</div></div>';
  }).join("");
}

function renderAll(){
  renderStatus();
  renderMembers();
}

/* ---------- actions ---------- */

function setMsg(text, bad){
  els.actionMsg.textContent = text || "";
  els.actionMsg.className = "action-msg" + (bad ? " bad" : "");
}

els.startBtn.addEventListener("click", function(){
  if(!cloudOn || !cloud.ok){ setMsg("Cloud database is not connected.", true); return; }
  if(currentHost() && !isStale()){ setMsg("Start blocked. "+currentHost()+" is already hosting.", true); return; }
  els.startBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_START", issued_by:"host", status:"queued"})
    .then(function(){
      setMsg("Start request sent. Waiting for the host device to claim the lock and boot the server.");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

els.stopBtn.addEventListener("click", function(){
  var host = currentHost();
  if(!host){ return; }
  els.stopBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_STOP", issued_by:host, status:"queued"})
    .then(function(){
      setMsg("Stop request sent. Host device will save the world, upload it to Drive, then free the lock.");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

if(els.copyAddrBtn){
  els.copyAddrBtn.addEventListener("click", function(){
    var addr = getActiveJoinAddress();
    var hostOnly = addr.split(":")[0] || DEFAULT_HOST_ONLY;
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(hostOnly).then(function(){
        setMsg("Copied address: "+hostOnly+" (Port: "+(addr.split(":")[1] || "19132")+")");
      }).catch(function(){
        setMsg("Address: "+hostOnly+" | Port: "+(addr.split(":")[1] || "19132"));
      });
    } else {
      setMsg("Address: "+hostOnly+" | Port: "+(addr.split(":")[1] || "19132"));
    }
  });
}

/* ---------- native Android host engine ---------- */

function setPill(el, ok, label){
  if(!el) return;
  el.textContent = label + ": " + (ok ? "ready" : "missing");
  el.className = "chip " + (ok ? "live-chip" : "muted-chip");
}

function refreshEngineState(){
  if(!enginePlugin || !els.engineCard) return;
  els.engineCard.hidden = false;
  enginePlugin.getState().then(function(st){
    if(els.engineBadge) els.engineBadge.textContent = (st.state || "idle").toUpperCase();
    if(els.engineMsg) els.engineMsg.textContent = st.message || "Ready";
    setPill(els.engRuntimePill, !!st.installed, "Runtime");
    setPill(els.engPlayitPill, !!st.hasPlayitCfg, "playit.toml");
    setPill(els.engRclonePill, !!st.hasRcloneCfg, "rclone.conf");
    if(els.engHostName && !els.engHostName.value && st.hostName){
      els.engHostName.value = st.hostName;
    }
    var canStart = !!st.installed && !!st.hasPlayitCfg && !!st.hasRcloneCfg && !st.running;
    if(els.engInstallBtn) els.engInstallBtn.disabled = !!st.running;
    if(els.engStartBtn) els.engStartBtn.disabled = !canStart;
    if(els.engStopBtn) els.engStopBtn.disabled = !st.running;
    if(els.engLog) els.engLog.textContent = st.logTail || "No engine logs yet.";
  }).catch(function(){});
}

if(enginePlugin){
  if(els.engInstallBtn){
    els.engInstallBtn.addEventListener("click", function(){
      setMsg("Installing ToxicVein Host Engine inside this phone (takes a few minutes)...");
      enginePlugin.installRuntime().then(refreshEngineState).catch(function(e){ setMsg(e.message, true); });
    });
  }
  if(els.engImportPlayitBtn){
    els.engImportPlayitBtn.addEventListener("click", function(){
      enginePlugin.importConfig({kind:"playit"}).then(function(){
        setMsg("Imported playit.toml.");
        refreshEngineState();
      }).catch(function(e){ setMsg(e.message, true); });
    });
  }
  if(els.engImportRcloneBtn){
    els.engImportRcloneBtn.addEventListener("click", function(){
      enginePlugin.importConfig({kind:"rclone"}).then(function(){
        setMsg("Imported rclone.conf.");
        refreshEngineState();
      }).catch(function(e){ setMsg(e.message, true); });
    });
  }
  if(els.engStartBtn){
    els.engStartBtn.addEventListener("click", function(){
      var name = (els.engHostName && els.engHostName.value.trim()) || "AndroidHost";
      setMsg("Starting ToxicVein server directly on this phone as "+name+"...");
      enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN})
        .then(refreshEngineState)
        .catch(function(e){ setMsg(e.message, true); });
    });
  }
  if(els.engStopBtn){
    els.engStopBtn.addEventListener("click", function(){
      setMsg("Stopping phone host and uploading world to Google Drive...");
      enginePlugin.stopHost().then(refreshEngineState).catch(function(e){ setMsg(e.message, true); });
    });
  }
  setInterval(refreshEngineState, 3000);
  refreshEngineState();
}

/* ---------- live sync ---------- */

function sync(){
  if(!cloudOn){ renderAll(); return Promise.resolve(); }
  return Promise.all([
    sbGet("tv_status?id=eq.1&select=*"),
    sbGet("tv_rules?id=eq.1&select=max_players"),
    sbGet("tv_sessions?select=id,host_name,started_at,ended_at,duration_min,peak_ram_mb&order=started_at.desc&limit=500")
  ]).then(function(res){
    cloud.status = (res[0] && res[0][0]) || null;
    cloud.rules = (res[1] && res[1][0]) || null;
    cloud.sessions = res[2] || [];
    cloud.ok = true;
    cloud.error = "";
    cloud.lastSync = Date.now();
    renderAll();
  }).catch(function(e){
    cloud.ok = false;
    cloud.error = (e && e.message) ? e.message : "Network error";
    renderAll();
  });
}

setInterval(function(){
  sync();
  renderStatus();
}, POLL_MS);

document.addEventListener("visibilitychange", function(){
  if(!document.hidden) sync();
});
window.addEventListener("online", sync);

/* ---------- live updates & PWA ---------- */

function checkAppVersion(){
  fetch("./version.json?t=" + Date.now(), {cache:"no-store"})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(v){
      if(!v) return;
      if(els.appVersionTag && v.webVersion){
        els.appVersionTag.textContent = "v" + v.webVersion + " • Live auto-updating";
      }
      if(els.downloadWrap && isNativeApp){
        els.downloadWrap.style.display = "none";
      }
      if(els.updateBanner && isNativeApp && v.apkVersionCode && installedApkCode > 0 && Number(v.apkVersionCode) > installedApkCode){
        els.updateBanner.hidden = false;
        if(els.updateBannerText){
          els.updateBannerText.textContent = "New Android APK update (v" + (v.apkVersion || v.apkVersionCode) + ") is ready.";
        }
        if(els.updateBannerLink && v.apkUrl){
          els.updateBannerLink.href = v.apkUrl;
        }
      }
    })
    .catch(function(){});
}

if(isNativeApp && els.downloadWrap){
  els.downloadWrap.style.display = "none";
}

if("serviceWorker" in navigator){
  window.addEventListener("load", function(){
    navigator.serviceWorker.register("./sw.js").catch(function(){});
  });
}

checkAppVersion();
sync();
})();
