(function(){
"use strict";

var MEMBERS = [
  {name:"Gallantmjy", tag:"Owner"},
  {name:"NOTYOURTYPE2447", tag:"Co-op"},
  {name:"Sumitmmm", tag:"Friend"},
  {name:"Smithyboi2000", tag:"Friend"},
  {name:"FunnyShelf2146", tag:"Friend"}
];
var OWNER = "Gallantmjy";
var COOP = ["Gallantmjy","NOTYOURTYPE2447"];
var cfg = window.TV_CONFIG || {};
var cloudOn = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
var POLL_MS = 4000;
var STALE_MS = 90000;

var cloud = {
  ok:false, lastSync:null, error:"",
  status:null, rules:null, sessions:[], commands:[]
};
var rulesDirty = false;
var lastSyncAttempt = 0;

var apkUaMatch = (navigator.userAgent || "").match(/ToxicVeinAPK\/(\d+)/);
var installedApkCode = apkUaMatch ? parseInt(apkUaMatch[1], 10) : 0;
var isNativeApp = installedApkCode > 0 || !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
var els = {};
["modeBadge","syncBadge","statusDot","statusText","statusMeta","joinAddress","playersOnline","ramUsed",
 "whoAmI","joinInput","startBtn","stopBtn","actionMsg","memberList",
 "ruleMaxPlayers","ruleViewDistance","ruleSimDistance","ruleBackups","ruleOnlyListed","ruleAutoUpload",
 "ruleSelfTpOff","ruleNoDeathPos","saveRulesBtn","rulesSaved","cmdType","cmdText","sendCmdBtn","cmdQueue","activityLog",
 "downloadWrap","appVersionTag","updateBanner","updateBannerText","updateBannerLink"
].forEach(function(id){ els[id] = document.getElementById(id); });

MEMBERS.forEach(function(m){
  var o = document.createElement("option");
  o.value = m.name; o.textContent = m.name;
  els.whoAmI.appendChild(o);
});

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
function fmtTime(d){
  var dt = new Date(d);
  if(isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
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
function sbPatch(path, body){
  return fetch(sbUrl(path), {
    method:"PATCH",
    headers: sbHeaders({"Prefer":"return=minimal"}),
    body: JSON.stringify(body)
  }).then(function(r){ if(!r.ok) throw new Error("Database update failed ("+r.status+")"); return true; });
}

/* ---------- rendering ---------- */

function renderRules(force){
  var r = cloud.rules;
  if(!r) return;
  if(rulesDirty && !force) return;
  els.ruleMaxPlayers.value = r.max_players;
  els.ruleViewDistance.value = r.view_distance;
  els.ruleSimDistance.value = r.sim_distance;
  els.ruleBackups.value = r.keep_backups;
  els.ruleOnlyListed.checked = !!r.only_listed_hosts;
  els.ruleAutoUpload.checked = !!r.auto_upload;
  els.ruleSelfTpOff.checked = !!r.selftp_default_off;
  els.ruleNoDeathPos.checked = !!r.block_deathpos;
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

function renderStatus(){
  var st = cloud.status;
  var ru = cloud.rules;
  var host = currentHost();
  var stale = isStale();
  var maxPlayers = ru ? ru.max_players : 5;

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
    els.statusMeta.textContent = "Started "+fmtDateTime(st.started_at)+". Friends join with the tunnel address below.";
  } else {
    els.statusText.textContent = "Offline. No one is hosting.";
    els.statusMeta.textContent = "Open the host agent on the host phone and press Request host start.";
  }

  els.joinAddress.textContent = host && st.join_address ? st.join_address : (host ? "Publishing..." : "—");
  els.playersOnline.textContent = (host && st.players_online != null ? st.players_online : 0) + " / " + maxPlayers;
  els.ramUsed.textContent = host ? fmtRam(st.ram_mb) : "—";

  els.startBtn.disabled = !cloudOn || !cloud.ok || (!!host && !stale);
  els.stopBtn.disabled = !cloudOn || !cloud.ok || !host;
}

function sessionMinutes(s, host){
  if(typeof s.duration_min === "number" && s.duration_min !== null) return s.duration_min;
  var a = new Date(s.started_at).getTime();
  if(s.ended_at){
    var b = new Date(s.ended_at).getTime();
    return Math.max(0, (b-a)/60000);
  }
  if(s.host_name === host) return Math.max(0, (Date.now()-a)/60000);
  return 0;
}

function renderMembers(){
  var host = currentHost();
  var totals = {}, last = {};
  MEMBERS.forEach(function(m){ totals[m.name] = 0; });
  cloud.sessions.forEach(function(s){
    if(!s || !s.host_name) return;
    totals[s.host_name] = (totals[s.host_name] || 0) + sessionMinutes(s, host);
    var t = s.ended_at || s.started_at;
    if(!last[s.host_name] || new Date(t) > new Date(last[s.host_name])) last[s.host_name] = t;
  });
  els.memberList.innerHTML = MEMBERS.map(function(m){
    var live = host === m.name;
    var mins = totals[m.name] || 0;
    var lastText = last[m.name] ? fmtDateTime(last[m.name]) : "Never yet";
    var right = live ? ("Hosting now • RAM "+fmtRam(cloud.status.ram_mb)) : "Offline";
    return '<div class="member'+(live?' live':'')+'">'
      + '<div><strong>'+esc(m.name)+'</strong> <span class="tag">'+esc(m.tag)+'</span>'
      + (live ? ' <span class="tag live-tag">HOSTING NOW</span>' : '')
      + '<div class="meta">Total hosted: '+esc(fmtMinutes(mins))+' • Last hosted: '+esc(lastText)+'</div></div>'
      + '<div class="meta">'+esc(right)+'</div></div>';
  }).join("");
}

function cmdText(c){
  if(c === "HOST_START") return "Request host start";
  if(c === "HOST_STOP") return "Request host stop and upload world";
  if(c === "save-all") return "Save world";
  if(c === "day") return "Set day (co-op)";
  if(c === "clearweather") return "Clear weather (co-op)";
  if(c === "reload-rules") return "Reload saved rules";
  if(c.indexOf("say:") === 0) return "Server message: "+c.slice(4);
  return c;
}
function statusText(s){
  if(s === "executed") return "done";
  if(s === "failed") return "rejected";
  if(s === "ignored") return "ignored";
  return "waiting for host phone";
}

function renderCommands(){
  var list = cloud.commands || [];
  if(!list.length){
    els.cmdQueue.innerHTML = "<li>No commands queued yet.</li>";
    return;
  }
  els.cmdQueue.innerHTML = list.map(function(c){
    return '<li>'+esc(fmtDateTime(c.created_at))+' • '+esc(c.issued_by)+' • '+esc(cmdText(c.command_text))
      + '<span class="st"> • '+esc(statusText(c.status))+'</span></li>';
  }).join("");
}

function renderActivity(){
  var items = [];
  (cloud.sessions || []).forEach(function(s){
    if(s.started_at) items.push({t:s.started_at, text:s.host_name+" started hosting"});
    if(s.ended_at) items.push({t:s.ended_at, text:s.host_name+" stopped hosting ("+fmtMinutes(sessionMinutes(s, currentHost()))+")"});
  });
  (cloud.commands || []).forEach(function(c){
    items.push({t:c.created_at, text:"Command: "+cmdText(c.command_text)+" • "+c.issued_by+" • "+statusText(c.status)});
  });
  items.sort(function(a,b){ return new Date(b.t) - new Date(a.t); });
  items = items.slice(0, 25);
  els.activityLog.innerHTML = items.length
    ? items.map(function(i){ return "<li>"+esc(fmtDateTime(i.t))+" - "+esc(i.text)+"</li>"; }).join("")
    : "<li>No activity yet.</li>";
}

function renderAll(){
  renderStatus();
  renderMembers();
  renderCommands();
  renderActivity();
  renderRules(false);
}

/* ---------- actions ---------- */

function setMsg(text, bad){
  els.actionMsg.textContent = text || "";
  els.actionMsg.className = "action-msg" + (bad ? " bad" : "");
}
function setSaved(text){
  els.rulesSaved.textContent = text || "";
}

els.startBtn.addEventListener("click", function(){
  var who = els.whoAmI.value;
  if(!cloudOn || !cloud.ok){ setMsg("Cloud database is not connected.", true); return; }
  if(currentHost() && !isStale()){ setMsg("Start blocked. "+currentHost()+" is already hosting.", true); return; }
  els.startBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_START", issued_by:who, status:"queued"})
    .then(function(){
      setMsg("Start request sent for "+who+". Open the host agent on "+who+"'s phone if it is not listening.");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

els.stopBtn.addEventListener("click", function(){
  var host = currentHost();
  var who = els.whoAmI.value;
  if(!host){ return; }
  if(who !== host && who !== OWNER){
    setMsg("Only the current host ("+host+") or the owner can stop the server.", true);
    return;
  }
  els.stopBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_STOP", issued_by:who, status:"queued"})
    .then(function(){
      setMsg("Stop request sent. The host phone will save the world, upload it to Drive, then free the lock.");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

els.saveRulesBtn.addEventListener("click", function(){
  if(!cloudOn || !cloud.ok){ setSaved("Database not connected."); return; }
  var rules = {
    max_players: Math.min(10, Math.max(1, parseInt(els.ruleMaxPlayers.value||"5",10))),
    view_distance: Math.min(12, Math.max(4, parseInt(els.ruleViewDistance.value||"6",10))),
    sim_distance: Math.min(12, Math.max(4, parseInt(els.ruleSimDistance.value||"4",10))),
    keep_backups: Math.min(5, Math.max(1, parseInt(els.ruleBackups.value||"3",10))),
    only_listed_hosts: els.ruleOnlyListed.checked,
    auto_upload: els.ruleAutoUpload.checked,
    selftp_default_off: els.ruleSelfTpOff.checked,
    block_deathpos: els.ruleNoDeathPos.checked,
    updated_by: OWNER,
    updated_at: new Date().toISOString()
  };
  setSaved("Saving...");
  sbPatch("tv_rules?id=eq.1", rules)
    .then(function(){
      rulesDirty = false;
      setSaved("Saved at "+new Date().toLocaleTimeString());
      return sync();
    })
    .catch(function(e){ setSaved("Save failed: "+e.message); });
});

["ruleMaxPlayers","ruleViewDistance","ruleSimDistance","ruleBackups","ruleOnlyListed","ruleAutoUpload","ruleSelfTpOff","ruleNoDeathPos"].forEach(function(id){
  els[id].addEventListener("input", function(){ rulesDirty = true; });
  els[id].addEventListener("change", function(){ rulesDirty = true; });
});

els.sendCmdBtn.addEventListener("click", function(){
  if(!cloudOn || !cloud.ok){ setMsg("Cloud database is not connected.", true); return; }
  var who = els.whoAmI.value;
  var type = els.cmdType.value;
  var text = els.cmdText.value.trim().replace(/\s+/g," ");
  var cmd;
  if(type === "say"){
    cmd = "say:"+(text || "ToxicVein server message");
  } else if(type === "day" || type === "clearweather"){
    if(COOP.indexOf(who) === -1){
      setMsg("Co-op rule: only Gallantmjy or NOTYOURTYPE2447 can use day or clear weather.", true);
      return;
    }
    cmd = type;
  } else if(type === "save-all"){
    cmd = "save-all";
  } else {
    cmd = "reload-rules";
  }
  sbInsert("tv_commands", {command_text:cmd, issued_by:who, status:"queued"})
    .then(function(){
      els.cmdText.value = "";
      setMsg("Command queued for the host phone.");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); });
});

/* ---------- live sync ---------- */

function sync(){
  lastSyncAttempt = Date.now();
  if(!cloudOn){ renderAll(); return Promise.resolve(); }
  return Promise.all([
    sbGet("tv_status?id=eq.1"),
    sbGet("tv_rules?id=eq.1"),
    sbGet("tv_sessions?select=id,host_name,started_at,ended_at,duration_min,peak_ram_mb&order=started_at.desc&limit=300"),
    sbGet("tv_commands?select=id,command_text,issued_by,status,created_at,executed_at&order=created_at.desc&limit=25")
  ]).then(function(res){
    cloud.status = (res[0] && res[0][0]) || null;
    cloud.rules = (res[1] && res[1][0]) || null;
    cloud.sessions = res[2] || [];
    cloud.commands = res[3] || [];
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
      if(els.appVersionTag && v.apkVersion){
        els.appVersionTag.textContent = "v" + v.apkVersion + " • Live auto-updating";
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
