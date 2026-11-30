local a={cache={}::any}do do local function __modImpl()




local b={}

local function getState()
local c=getgenv().MCP_AntiAFKState
if type(c)~="table"then
c={}
getgenv().MCP_AntiAFKState=c
end
return c
end

local function isConnected(c)
if c.Connection==nil then
return false
end
local d,e=pcall(function()
return c.Connection.Connected
end)
if d and e==true then
return true
end

c.Connection=nil
return false
end

local function onIdled()
pcall(function()
local c=game:GetService"VirtualUser"
c:CaptureController()
c:ClickButton2(Vector2.new())
end)
end



function b.Ensure()
local c=getState()
if isConnected(c)then
return true
end

local d,e=pcall(function()
local d=game:GetService"Players".LocalPlayer
if not d then
return nil
end
return d.Idled:Connect(onIdled)
end)

if d and e~=nil then
c.Connection=e
return true
end
return false
end


function b.Disable()
local c=getState()
if c.Connection~=nil then
pcall(function()
c.Connection:Disconnect()
end)
c.Connection=nil
end
return true
end


function b.Status()
local c=getgenv().MCP_AntiAFKState
local d=false
if type(c)=="table"then
d=isConnected(c)
end
return{
active=d,
disabledByConfig=getgenv().MCP_DisableAntiAFK==true,
}
end

return b end function a.a():typeof(__modImpl())local b=a.cache.a if not b then b={c=__modImpl()}a.cache.a=b end return b.c end end do local function __modImpl()

return function(b)
local c=b.HttpService
local d=b.BridgeURL
local e=b.WebSocketAvailable
local f=b.GetRegistrationInfo
local g=b.SanitizeForOutput
local h=b.LuaEncode


local i,j do
local k=d:match"^([^:/]+)"or d
local l=k=="localhost"or k=="127.0.0.1"or k=="::1"
or k:match"^192%.168%."or k:match"^10%."or k:match"^172%."
or k:match"^%d+%.%d+%.%d+%.%d+$"
if l then
i,j="ws://","http://"
else
i,j="wss://","https://"
end
end

local k={};do
k.__index=k

function k.BindToType(l,m,n)
l.Callbacks[m]=n
end

function k.BindToTypeRaw(l,m,n)
l.Callbacks[m]=n
l.RawCallbacks=l.RawCallbacks or{}
l.RawCallbacks[m]=true
end

function k.CreateAlias(l,m,n)
for o,p in n do
l.Callbacks[p]=l.Callbacks[m]
if l.RawCallbacks and l.RawCallbacks[m]then
l.RawCallbacks[p]=true
end
end
end

function k.HandleMessage(l,m)
if l.Callbacks[m.type]then
local n,o=pcall(function()
return l.Callbacks[m.type](m)
end)

if n and o==nil then
return nil
end

if not n then
return l:FormatResponse(o,m.id,true)
end

if l.RawCallbacks and l.RawCallbacks[m.type]then
return{
output=tostring(o),
success=true,
id=m.id
}
end

return l:FormatResponse(o,m.id,false)
end
return nil
end

function k.FormatResponse(l,m,n,o)
if o then
return{
error=tostring(m),
success=false,
id=n
}
end

local p=g(m)
if typeof(p)~="table"then
p={p}
end

return{
output=h(p,{
Prettify=false
}),
success=true,
id=n
}
end

function k.IsAlive(l)
local m,n=pcall(function()
local m
local n=task.spawn(function()
local n,o=pcall(request,{
Url=j..d,
Method="GET"
})

if n then
m=o
end
end)

local o=os.clock()
repeat task.wait(0.05)until m~=nil or os.clock()-o>5

if m==nil then
task.cancel(n)
return false
end

if m.StatusCode==426 or m.StatusCode==200 then
return true
end

return false
end)

if not m then
return false
end

return n
end
end

local l=setmetatable({},{__index=k});do
l.__index=l

function l.new()
local m=setmetatable({},l)

local n=0.5
local o=5
local p=10
local q=0

while not m:IsAlive()do
q+=1
if q>=p then
error("Failed to connect to bridge server after "..p.." attempts")
end
task.wait(n)
n=math.min(n*1.5,o)
end

local r
local s=task.spawn(function()
local s,t=pcall(function()
return WebSocket.connect(i..d)
end)
if s then
r=t
end
end)

local t=os.clock()
repeat task.wait(0.05)until r~=nil or os.clock()-t>5

if r==nil then
task.cancel(s)
error"WebSocket connection timed out after 5 seconds"
end

m.WebSocket=r
m.Connected=true
m.Callbacks={}
m.ClientId=nil

m.WebSocket:Send(c:JSONEncode(f()))

m.AliveThread=task.spawn(function()
local u=0
while task.wait(1)do
if not m.Connected then
continue
end

if m.WebSocket then
u=0
continue
end

if m:IsAlive()then
u=0
continue
end

u+=1
if u<3 then
continue
end

m.Connected=false
break
end

pcall(function()
m.WebSocket:Close()
end)
end)

m.WebSocket.OnMessage:Connect(function(u)
local v=c:JSONDecode(u)

if v.type=="registered"then
m.ClientId=v.clientId
return
end

local w=m:HandleMessage(v)
if w then
m.WebSocket:Send(c:JSONEncode(w))
end
end)

m.WebSocket.OnClose:Connect(function()
m.Connected=false
end)

if m.WebSocket.OnError then
m.WebSocket.OnError:Connect(function()
m.Connected=false
end)
end

return m
end

function l.WaitForDisconnect(m)
while m.Connected do
task.wait(0.1)
end
end
end

local m=setmetatable({},{__index=k});do
m.__index=m

function m.new()
local n=setmetatable({},m)

local o=0.5
local p=5
local q=10
local r=0

while not n:IsAlive()do
r+=1
if r>=q then
error("Failed to connect to bridge server after "..q.." attempts")
end
task.wait(o)
o=math.min(o*1.5,p)
end

n.Connected=true
n.Callbacks={}
n.PollInterval=0.1
n.ClientId=nil

pcall(function()
local s=request{
Url=j..d.."/register",
Method="POST",
Headers={["Content-Type"]="application/json"},
Body=c:JSONEncode(f()),
}
if s.StatusCode==200 and s.Body then
local t=c:JSONDecode(s.Body)
n.ClientId=t.clientId
end
end)

n.PollThread=task.spawn(function()
local s=0

while n.Connected do
local t=false local
u=pcall(function()
local u=j..d.."/poll"
if n.ClientId then
u=u.."?clientId="..n.ClientId
end
local v=request{
Url=u,
Method="GET"
}

if v.StatusCode~=204 and v.StatusCode~=200 then
s+=1
if s>=3 then
n.Connected=false
end

return
end

s=0

if v.Body and v.Body~=""then
local w=c:JSONDecode(v.Body)
local x={}
if typeof(w)=="table"and w.type==nil and#w>0 then
x=w
elseif typeof(w)=="table"and w.type~=nil then
x={w}
end

for y,z in ipairs(x)do
t=true
task.spawn(function()
local A=n:HandleMessage(z)
if A==nil then return end

request{
Url=j..d.."/respond",
Method="POST",
Headers={
["Content-Type"]="application/json"
},
Body=c:JSONEncode(A)
}
end)
end
end
end)

if not u then
s+=1
if s>=3 then
n.Connected=false
end
end

if not t then
task.wait(n.PollInterval)
end
end
end)

return n
end

function m.WaitForDisconnect(n)
while n.Connected do
task.wait(0.1)
end
end
end

local function CreateBridge()
if e then
local n,o=pcall(function()
return l.new()
end)

if n then
return o
end
end

return m.new()
end

return{
CreateBridge=CreateBridge,
}
end end function a.b():typeof(__modImpl())local b=a.cache.b if not b then b={c=__modImpl()}a.cache.b=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b

function b.new(c)
local d=setmetatable(c,b)
d.Queue={}
d.QueueHead=1
d.QueueTail=0
d.ActiveWorkers=0
d.ManagerGeneration=0
d.IsDestroyed=false
d.TaskLibrary=c.TaskLibrary or task
d:Reset()
return d
end

function b.QueueOperation(c,...)
if c.IsDestroyed then return end
c.QueueTail+=1
c.Queue[c.QueueTail]=table.pack(...)
c:DrainQueue()
end

function b.DrainQueue(c,d)
if c.IsDestroyed then return end
if d~=nil and c.ManagerGeneration~=d then return end

local e=c.ManagerGeneration
while c.ActiveWorkers<c.MaxConcurrent and c.QueueHead<=c.QueueTail do
local f=c.Queue[c.QueueHead]
c.Queue[c.QueueHead]=nil
c.QueueHead+=1
if not f then continue end

c.ActiveWorkers+=1
c.TaskLibrary.defer(function()
local g=f
while g do
if not c.IsDestroyed and c.ManagerGeneration==e then
local h,i=pcall(
c.MainCallback,
table.unpack(g,1,g.n)
)
if not h then
if c.OnError then
pcall(
c.OnError,
i,
table.unpack(g,1,g.n)
)
end
end
end

if c.IsDestroyed or c.ManagerGeneration~=e or c.ActiveWorkers>c.MaxConcurrent then
break
end

if c.QueueHead<=c.QueueTail then
g=c.Queue[c.QueueHead]
c.Queue[c.QueueHead]=nil
c.QueueHead+=1
else
g=nil
end
end

c.ActiveWorkers=math.max(0,c.ActiveWorkers-1)
c:DrainQueue()
end)
end
end

function b.Reset(c)
if c.IsDestroyed then return end
c.Queue={}
c.QueueHead=1
c.QueueTail=0
c.ManagerGeneration+=1
c:DrainQueue()
end

function b.SetMaxConcurrent(c,d)
c.MaxConcurrent=math.max(1,math.floor(tonumber(d)or 1))
c:DrainQueue()
end

function b.Destroy(c)
if c.IsDestroyed then return end
c.IsDestroyed=true
table.clear(c.Queue)
c.QueueHead=1
c.QueueTail=0
end

b.Stop=b.Destroy

return b end function a.c():typeof(__modImpl())local b=a.cache.c if not b then b={c=__modImpl()}a.cache.c=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b

local c={
mapped=true,
failed=true,
}

local d={
queued={mapping=true,deferred=true,awaiting_upload=true,failed=true,removed=true},
mapping={queued=true,deferred=true,awaiting_upload=true,failed=true,removed=true},
deferred={queued=true,awaiting_upload=true,failed=true,removed=true},
awaiting_upload={mapped=true,failed=true,removed=true},
mapped={removed=true},
failed={queued=true,removed=true},
removed={},
}

function b.new()
return setmetatable({
jobs={},
instances=setmetatable({},{__mode="v"}),
total=0,
processed=0,
skipped=0,
disabled=false,
statusDirty=false,
clientId=nil,
workers=nil,
configuredWorkers=0,
currentWorkers=0,
successesSinceWorkerAdjustment=0,
descendantConnection=nil,
initialScanRunning=false,
initialScanFinished=false,
generation=0,
session=nil,
stateVersion=0,
upload={
queue={},
head=1,
tail=0,
bytes=0,
thread=nil,
},
bridge=nil,
sourceCacheByHash={},
sourceCacheCheckedByHash={},
scriptHashByDebugId={},
},b)
end

function b.IsActiveSession(e,f,g,h)
return(
e.session==f and
e.generation==g and
e.clientId==h
)
end

function b.IsFinished(e,f)
local g=f==nil and e.processed or f
return e.disabled or(
e.initialScanFinished and
g>=e.total
)
end

function b.Reset(e,f,g)
e.generation+=1
e.session=g
e.stateVersion=0
e.currentWorkers=e.configuredWorkers
e.successesSinceWorkerAdjustment=0
e.jobs={}
e.instances=setmetatable({},{__mode="v"})
e.total=0
e.processed=0
e.skipped=0
e.statusDirty=true
e.disabled=false
e.clientId=f
e.scriptHashByDebugId={}
e.sourceCacheCheckedByHash={}
e.initialScanRunning=false
e.initialScanFinished=false
end

function b.EnsureJob(e,f)
local g=e.jobs[f]
if g then return g,false end

g={debugId=f,generation=e.generation}
e.jobs[f]=g
e.total+=1
e.stateVersion+=1
e.statusDirty=true
return g,true
end

function b.TrackJob(e,f)
local g=e.jobs[f]
if g and g.state~="failed"then return nil end

if not g then
g=e:EnsureJob(f)
else
g.generation=e.generation
end
g.mappingAttempts=0
e:SetJobState(g,"queued")
return g
end

function b.TryStartMapping(e,f)
if e.jobs[f.debugId]~=f or f.generation~=e.generation then return false end
if f.state~="queued"then return false end
e:SetJobState(f,"mapping")
return true
end

function b.CanDeferScanJob(e,f,g)
return(
f~=nil and
f.generation==g and
g==e.generation and
f.state=="queued"
)
end

function b.SetJobState(e,f,g)
local h=f.state
if h==g then return false end
if h~=nil and not d[h][g]then
error("Invalid script mapping transition: "..tostring(h).." -> "..tostring(g))
end

if h=="mapped"then
e.processed=math.max(0,e.processed-1)
elseif h=="failed"then
e.processed=math.max(0,e.processed-1)
e.skipped=math.max(0,e.skipped-1)
end

if g=="mapped"then
e.processed+=1
elseif g=="failed"then
e.processed+=1
e.skipped+=1
elseif g=="removed"then
e.total=math.max(0,e.total-1)
end

f.state=g
if c[h]or c[g]or g=="removed"then
e.stateVersion+=1
e.statusDirty=true
end
return true
end

return b end function a.d():typeof(__modImpl())local b=a.cache.d if not b then b={c=__modImpl()}a.cache.d=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b
local c=0

function b.new(d,e,f)
local g=math.max(0,math.floor(tonumber(e)or 0))
local h=math.max(g,c+1)
c=h
return setmetatable({
id=d,
startedAt=h,
generation=f,
revision=0,
started=false,
},b)
end

function b.NextRevision(d)
d.revision+=1
return d.revision
end

function b.MarkStarted(d)
d.started=true
end

return b end function a.e():typeof(__modImpl())local b=a.cache.e if not b then b={c=__modImpl()}a.cache.e=b end return b.c end end do local function __modImpl()

local b={}

function b.CanAttemptBuiltIn(c,d,e)
return(
c.builtinAttempted~=true and
c.builtinDisabled~=true and
d<=e
)
end

function b.MarkBuiltInAttempted(c)
c.builtinAttempted=true
end

function b.DisableBuiltIn(c)
c.builtinAttempted=true
c.builtinDisabled=true
c.useDirectBuiltin=false
end

return b end function a.f():typeof(__modImpl())local b=a.cache.f if not b then b={c=__modImpl()}a.cache.f=b end return b.c end end do local function __modImpl()

local b=a.f()

local c={}

function c.MaterializeServerFallback(d,e)
b.DisableBuiltIn(d)
if type(d.bytecode)=="string"then
return true
end

local f,g=e()
if not f then
return false,g
end

d.bytecode=g
return true
end

return c end function a.g():typeof(__modImpl())local b=a.cache.g if not b then b={c=__modImpl()}a.cache.g=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b

function b.new(c,d)
c.configuredWorkers=d
c.currentWorkers=d
return setmetatable({pipeline=c},b)
end

function b.Reduce(c)
local d=c.pipeline
local e=math.max(4,math.floor(d.currentWorkers/2))
if e>=d.currentWorkers then return end

d.currentWorkers=e
d.successesSinceWorkerAdjustment=0
if d.workers then
d.workers:SetMaxConcurrent(e)
end
end

function b.RecordSuccess(c)
local d=c.pipeline
if d.currentWorkers>=d.configuredWorkers then return end

d.successesSinceWorkerAdjustment+=1
if d.successesSinceWorkerAdjustment<100 then return end

d.successesSinceWorkerAdjustment=0
d.currentWorkers+=1
if d.workers then
d.workers:SetMaxConcurrent(d.currentWorkers)
end
end

return b end function a.h():typeof(__modImpl())local b=a.cache.h if not b then b={c=__modImpl()}a.cache.h=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b

function b.new(c,d)
d=d or{}
return setmetatable({
pipeline=c,
clock=d.Clock or os.clock,
taskLibrary=d.TaskLibrary or task,
intervalSeconds=d.IntervalSeconds or 30,
maxDelaySeconds=d.MaxDelaySeconds or 300,
batchSize=d.BatchSize or 8,
thread=nil,
},b)
end

function b.Schedule(c,d)
local e=math.max(0,d.resyncRounds or 0)
local f=math.min(
c.intervalSeconds*(2^e),
c.maxDelaySeconds
)
d.nextResyncAt=c.clock()+f
end

function b.Cancel(c,d)
d.nextResyncAt=nil
d.resyncRounds=nil
end

function b.Defer(c,d)
d.nextResyncAt=c.clock()+c.intervalSeconds
end

function b.GetDue(c,d)
d=d or c.clock()
local e={}
for f,g in c.pipeline.jobs do
if(
g.generation==c.pipeline.generation and
g.state=="failed"and
type(g.nextResyncAt)=="number"and
g.nextResyncAt<=d
)then
table.insert(e,g)
end
end

table.sort(e,function(f,g)
if f.nextResyncAt==g.nextResyncAt then
return f.debugId<g.debugId
end
return f.nextResyncAt<g.nextResyncAt
end)
while#e>c.batchSize do
table.remove(e)
end
return e
end

function b.Claim(c,d,e)
e=e or c.clock()
if c.pipeline.jobs[d.debugId]~=d then return false end
if d.generation~=c.pipeline.generation or d.state~="failed"then return false end
if type(d.nextResyncAt)~="number"or d.nextResyncAt>e then return false end

d.resyncRounds=(d.resyncRounds or 0)+1
d.nextResyncAt=nil
d.errorMessage=nil
return c.pipeline:TrackJob(d.debugId)==d
end

function b.Start(c,d)
if c.thread then return end
c.thread=c.taskLibrary.spawn(function()
while true do
c.taskLibrary.wait(c.intervalSeconds)
pcall(d)
end
end)
end

function b.ProcessDue(c,d,e)
for f,g in c:GetDue()do
local h,i=pcall(d,g)
if not h then
if e then
e(g,i)
else
c:Defer(g)
end
end
end
end

return b end function a.i():typeof(__modImpl())local b=a.cache.i if not b then b={c=__modImpl()}a.cache.i=b end return b.c end end do local function __modImpl()

local b={}
b.__index=b
local c=warn or print

function b.new(d,e)
return setmetatable({
pipeline=d,
failedResync=e,
},b)
end

function b.Publish(d)
d.pipeline.statusDirty=true
end

function b.MarkMapped(d,e,f)
local g=d.pipeline
local h=g.jobs[e]
if h and(h.state=="mapped"or h.state=="failed"or h.state=="removed")then
return false
end

if not h then
h=g:EnsureJob(e)
end

g:SetJobState(h,"mapped")
if d.failedResync then d.failedResync:Cancel(h)end
h.prepared=nil
h.script=nil
if f~=false then d:Publish()end
return true
end

function b.MarkFailed(d,e,f,g)
local h=d.pipeline
local i=h.jobs[e]
if i and(i.state=="mapped"or i.state=="failed"or i.state=="removed")then
return false
end

if not i then
i=h:EnsureJob(e)
end

h:SetJobState(i,"failed")
if d.failedResync then d.failedResync:Schedule(i)end
i.errorMessage=tostring(f or"unknown error")
i.prepared=nil
i.script=nil
c("[Roblox Executor MCP] Script mapping skipped "..tostring(e)..": "..tostring(f or"unknown error"))
if g~=false then d:Publish()end
return true
end

return b end function a.j():typeof(__modImpl())local b=a.cache.j if not b then b={c=__modImpl()}a.cache.j=b end return b.c end end do local function __modImpl()

return function(b)
local c=b.ScriptMappingPipeline
local d=b.HttpService
local e=b.BridgeURL
local f=b.JobStatus
local g=64
local h=8388608
local i=0.5
local j=5
local k=8

local function IsScriptMappingTransportReady(l)
return(
c.bridge~=nil and
c.bridge.Connected==true and
c.bridge.ClientId~=nil and
c.bridge.ClientId==l
)
end

local function UploadScriptSourceBatch(l,m)
if not l then return false end
if not IsScriptMappingTransportReady(l)then return false end
local n=c.generation
local o=c.session
if not o then return false end

local p={}
local q={}
for r,s in m or{}do
if s.kind=="remove"then
table.insert(q,s.debugId)
else
table.insert(p,{
debugId=s.debugId,
path=s.path,
source=s.source,
scriptHash=s.scriptHash,
})
end
end

local r=#p
local s=math.min(c.total,c.processed+r)
local t=c:IsFinished(s)
local u=o:NextRevision()

local v,w=pcall(request,{
Url="http://"..e.."/script-sources",
Method="POST",
Headers={
["Content-Type"]="application/json"
},
Body=d:JSONEncode{
clientId=l,
scripts=p,
removedScriptIds=q,
hasFinishedMapping=t,
sourcesToMap=c.total,
processedSources=s,
skippedSources=c.skipped,
mappingSessionId=o.id,
mappingSessionStartedAt=o.startedAt,
mappingRevision=u,
beginMappingSession=not o.started,
}
})

if not v or not w or w.StatusCode~=200 then return false,u end

if(
not c:IsActiveSession(o,n,l)
)then
return false,u,"stale_session"
end

local x=u
if type(w.Body)=="string"and w.Body~=""then
local y,z=pcall(function()
return d:JSONDecode(w.Body)
end)
if y and type(z)=="table"and type(z.acceptedMappingRevision)=="number"then
x=z.acceptedMappingRevision
end
end
if x~=u then return false,u end

o:MarkStarted()
return true,u
end

local function EnqueueScriptSourceUpload(l)
l.queuedBytes=if type(l.source)=="string"then#l.source else 0
c.upload.tail+=1
c.upload.queue[c.upload.tail]=l
c.upload.bytes+=l.queuedBytes
end

local function DequeueScriptSourceUpload()
if c.upload.head>c.upload.tail then return nil end
local l=c.upload.queue[c.upload.head]
c.upload.queue[c.upload.head]=nil
c.upload.head+=1
if l then c.upload.bytes=math.max(0,c.upload.bytes-(l.queuedBytes or 0))end
return l
end

local function ResetScriptSourceUploadQueue()
c.upload.queue={}
c.upload.head=1
c.upload.tail=0
c.upload.bytes=0
end

local function StartUploadQueue()
if c.upload.thread then return end

c.upload.thread=task.spawn(function()
while true do
if not IsScriptMappingTransportReady(c.clientId)then
task.wait(i)
continue
end
if c.upload.head>c.upload.tail then
if c.statusDirty then
local l=c.stateVersion
local m=UploadScriptSourceBatch(
c.clientId,
{}
)
if m and c.stateVersion==l then
c.statusDirty=false
end
end
task.wait(i)
continue
end

local l={}
local m=0
while c.upload.head<=c.upload.tail and#l<g do
local n=c.upload.queue[c.upload.head]
local o=if n and type(n.source)=="string"then#n.source else 0
if#l>0 and m+o>h then break end

local p=DequeueScriptSourceUpload()
if not p then continue end
local q=c.jobs[p.debugId]
local r=p.generation==c.generation and q~=nil
local s=r and(
(p.kind=="source"and q.state=="awaiting_upload")or
(p.kind=="remove"and q.state=="removed")
)
if s then
table.insert(l,p)
m+=o
end
end
if#l==0 then continue end

local n=c.stateVersion
local o=UploadScriptSourceBatch(c.clientId,l)
if o then
local p=0
for q,r in l do
if r.kind=="source"and r.generation==c.generation then
if f:MarkMapped(r.debugId,false)then
p+=1
end
end
end
c.statusDirty=
c.stateVersion~=n+p
else
local p=false
for q=#l,1,-1 do
local r=l[q]
if r.generation~=c.generation then
continue
end

r.attempts=(r.attempts or 0)+1
if r.kind=="source"and r.attempts>=j then
p=f:MarkFailed(
r.debugId,
"Source upload failed after "..tostring(r.attempts).." attempts.",
false
)or p
else
EnqueueScriptSourceUpload(r)
end
end
if p then f:Publish()end
local q=l[1]and l[1].attempts or 1
task.wait(math.min(2^math.max(0,q-1),k))
end

task.wait()
end
end)
end

return{
EnqueueScriptSourceUpload=EnqueueScriptSourceUpload,
IsScriptMappingTransportReady=IsScriptMappingTransportReady,
ResetScriptSourceUploadQueue=ResetScriptSourceUploadQueue,
StartUploadQueue=StartUploadQueue,
UploadQueueMaxBytes=33554432,
}
end end function a.k():typeof(__modImpl())local b=a.cache.k if not b then b={c=__modImpl()}a.cache.k=b end return b.c end end do local function __modImpl()

return function(b)
local c=b.ScriptMappingPipeline
local d=b.HttpService
local e=b.BridgeURL
local f=b.StripDecompilerBanner
local g=b.base64_encode
local h=b.BuiltInDecompile
local i=b.GetScriptHash
local j=b.DecompilerAttemptState
local k=b.PreparedScript
local l=b.Concurrency
local m=256
local n=2
local o=3
local p=8
local q=65
local r={
providerId=nil,
expiresAt=0,
refreshToken=nil,
blockedBuiltinUntil=0,
}
local s={
startedAt=nil,
lastAt=nil,
samples=0,
lastReportAt=0,
revision=0,
}

local function RunWithTimeout(t,u)
local v=false
local w=false
local x

local y=task.spawn(function()
w,x=pcall(u)
v=true
end)

local z=os.clock()+t
while not v and os.clock()<z do
task.wait(0.05)
end

if not v then
pcall(task.cancel,y)
return false,"Timed out after "..tostring(t).."s."
end

if not w then
return false,x
end

return true,x
end

local function RememberScriptSourceForHash(t,u)
if type(t)~="string"or t==""then return false end
if type(u)~="string"or u==""then return false end

c.sourceCacheByHash[t]=u
c.sourceCacheCheckedByHash[t]=true
return true
end

local function ReadScriptHash(t)
if type(i)~="function"then return nil end

local u,v=RunWithTimeout(n,function()
return i(t)
end)

if not u or type(v)~="string"or v==""then
return nil
end

return v
end

local function GetScriptHashForInstance(t)
local u=t:GetDebugId()
if c.scriptHashByDebugId[u]~=nil then
return c.scriptHashByDebugId[u]or nil
end

local v=ReadScriptHash(t)
c.scriptHashByDebugId[u]=v or false
return v
end

local function FetchCachedScriptSourceBatch(t,u)
if#u==0 then return true end

local v,w=pcall(request,{
Url="http://"..e.."/script-source-cache",
Method="POST",
Headers={
["Content-Type"]="application/json",Accept=
"application/json",
},
Body=d:JSONEncode{
clientId=t,
hashes=u,
},
})

if not v or type(w)~="table"or w.StatusCode~=200 or type(w.Body)~="string"then
return false
end

local x,y=pcall(function()
return d:JSONDecode(w.Body)
end)
if not x or type(y)~="table"or type(y.sources)~="table"then
return false
end

for z,A in ipairs(y.sources)do
if type(A)=="table"then
RememberScriptSourceForHash(A.scriptHash,A.source)
end
end

return true
end

local function FetchCachedScriptSources(t,u)
if type(request)~="function"then return end
if type(t)~="string"or t==""then return end
if type(u)~="table"then return end

local v={}
local w={}
local function flush()
local x=FetchCachedScriptSourceBatch(t,v)
if x then
for y,z in v do
c.sourceCacheCheckedByHash[z]=true
end
end
table.clear(v)
end

for x,y in ipairs(u)do
if(
type(y)=="string"and
y~=""and
not c.sourceCacheByHash[y]and
not c.sourceCacheCheckedByHash[y]and
not w[y]
)then
w[y]=true
table.insert(v,y)
if#v>=m then
flush()
end
end
end

flush()
end

local function ReadScriptBytecode(t)
local u,v=RunWithTimeout(o,function()
return getscriptbytecode(t)
end)
if not u or v==nil then
return false,v or"Failed to read script bytecode."
end
return true,v
end

local function TryBuiltInDecompile(t)
if type(h)~="function"then
return nil,0,"Executor built-in decompile is unavailable.",false
end

local u=os.clock()
local v,w=RunWithTimeout(p,function()
return h(t)
end)
local x=math.floor((os.clock()-u)*1000)
if not v then
local y=tostring(w or"Built-in decompile failed.")
return nil,x,y,string.find(y,"Timed out",1,true)~=nil
end
if type(w)~="string"or w==""then
return nil,x,"Built-in decompile returned no source.",false
end

return f(w),x
end

local function IsActiveMappingContext(t,u)
return(
t==c.generation and
u~=nil and
u==c.clientId
)
end

local function RefreshDecompilerPlan(t,u,v)
u=u or c.generation
v=v or c.clientId
if not IsActiveMappingContext(u,v)then return nil end
local w=os.clock()
if not t and r.expiresAt>w then
return r.providerId
end
if r.refreshToken then
local x=w+2
repeat task.wait()until not r.refreshToken or os.clock()>=x
return r.providerId
end
if type(request)~="function"then return nil end

local x={}
r.refreshToken=x

local y,z=RunWithTimeout(5,function()
return request{
Url="http://"..e.."/decompile-plan?clientId="..d:UrlEncode(v),
Method="GET",
Headers={Accept=
"application/json",
},
}
end)
if r.refreshToken~=x then return nil end
r.refreshToken=nil
if not IsActiveMappingContext(u,v)then return nil end
if not y or type(z)~="table"or z.StatusCode~=200 or type(z.Body)~="string"then
r.providerId=nil
r.expiresAt=w+0.25
return nil
end

local A,B=pcall(function()
return d:JSONDecode(z.Body)
end)
if not A or type(B)~="table"then
r.providerId=nil
r.expiresAt=w+0.25
return nil
end

r.providerId=if type(B.providerId)=="string"then B.providerId else nil
local C=math.max(0.25,math.min((tonumber(B.ttlMs)or 1000)/1000,5))
r.expiresAt=os.clock()+C
return r.providerId
end

local function ShouldUseDirectBuiltIn(t,u,v)
if t~="builtin"then return false end
if r.blockedBuiltinUntil>os.clock()then return false end
return type(h)=="function"and RefreshDecompilerPlan(false,u,v)=="builtin"
end

local function PostBuiltInObservation(t,u,v)
if not IsActiveMappingContext(u,v)then return end
local w=c.session
if not w then return end
s.revision+=1
t.clientId=v
t.providerId="builtin"
t.observationSessionId=w.id
t.observationSessionStartedAt=w.startedAt
t.observationRevision=s.revision
t.beginObservationSession=true
task.defer(function()
if not IsActiveMappingContext(u,v)then return end
pcall(request,{
Url="http://"..e.."/decompiler-observations",
Method="POST",
Headers={
["Content-Type"]="application/json",Accept=
"application/json",
},
Body=d:JSONEncode(t),
})
end)
end

local function ReportBuiltInDecompileSuccess(t,u,v)
if not IsActiveMappingContext(u,v)then return end
local w=os.clock()
if s.lastAt==nil or w-s.lastAt>2 then
s.startedAt=w
s.samples=0
end

s.lastAt=w
s.startedAt=s.startedAt or w
s.samples+=1
if w-s.startedAt<0.25 then return end
if w-s.lastReportAt<0.5 then return end
s.lastReportAt=w

local x=math.max(0.001,w-s.startedAt)
PostBuiltInObservation({
latencyMs=t,
successCount=s.samples,
throughputPerSecond=s.samples/x,
throughputWindowMs=x*1000,
throughputSamples=s.samples,
},u,v)
end

local function ReportBuiltInDecompileFailure(t,u,v,w,x)
if not IsActiveMappingContext(w,x)then return end
r.providerId=nil
r.expiresAt=0
r.blockedBuiltinUntil=os.clock()+5
if v==true then l:Reduce()end
PostBuiltInObservation({
latencyMs=u,
errorMessage=tostring(t or"Built-in decompile failed."),
timedOut=v==true,
},w,x)
end

local function RequestServerDecompile(t,u,v,w)
if type(request)~="function"then
return nil,"request function is unavailable"
end

u=if type(u)=="table"then u else{}
local x={
clientId=w,
bytecode=g(t),
builtinAvailable=type(h)=="function",
}
if type(u.builtinSource)=="string"then
x.builtinSource=u.builtinSource
end
if type(u.builtinLatencyMs)=="number"then
x.builtinLatencyMs=u.builtinLatencyMs
end
if type(u.requestedProvider)=="string"then
x.requestedProvider=u.requestedProvider
end
if type(u.disabledProviders)=="table"then
x.disabledProviders=u.disabledProviders
end

local y,z=RunWithTimeout(q,function()
return request{
Url="http://"..e.."/decompile",
Method="POST",
Headers={
["Content-Type"]="application/json",Accept=
"application/json",
},
Body=d:JSONEncode(x),
}
end)
if not y then
return nil,tostring(z)
end

if type(z)~="table"or type(z.Body)~="string"then
return nil,"Decompile server returned no response body."
end

local A,B=pcall(function()
return d:JSONDecode(z.Body)
end)
if not A or type(B)~="table"then
return nil,"Decompile server returned invalid JSON."
end

local C
if type(B.attemptedProviders)=="table"and type(B.attemptedProviders[1])=="string"then
C=B.attemptedProviders[1]
end

if B.ok==true and type(B.source)=="string"and B.source~=""then
return f(B.source),nil,false,C
end
if B.needsBuiltin==true and B.providerId=="builtin"then
return nil,nil,true,C
end

if type(B.error)=="string"and B.error~=""then
return nil,B.error,false,C
end
if type(B.attempts)=="table"then
return nil,table.concat(B.attempts,"\n\n"),false,C
end

return nil,"Decompile server failed without a detailed error.",false,C
end

local function PrepareScriptForMapping(t,u,v,w,x)
v=v or c.generation
w=w or c.clientId
local y=t:GetDebugId()
local z=GetScriptHashForInstance(t)
if u and z then
FetchCachedScriptSources(w,{z})
end

local A=z and c.sourceCacheByHash[z]or nil
if A then
return{
debugId=y,
scriptHash=z,
source=A,
}
end

local B=RefreshDecompilerPlan(false,v,w)
local C=x or B
local D=x=="builtin"
if D or ShouldUseDirectBuiltIn(C,v,w)then
return{
debugId=y,
scriptHash=z,
retryProviderId=x,
useDirectBuiltin=true,
forceDirectBuiltinRetry=D,
}
end

local E,F=ReadScriptBytecode(t)
if not E then
return nil,F
end

return{
debugId=y,
scriptHash=z,
bytecode=F,
retryProviderId=x,
}
end

local function BuildServerOptions(t,u)
local v={}
if type(t.retryProviderId)=="string"then
v.requestedProvider=t.retryProviderId
end
if type(u)=="table"then
for w,x in u do
v[w]=x
end
end
return if next(v)==nil then nil else v
end

local function TakeRetryServerOptions(t,u)
local v=BuildServerOptions(t,u)
t.retryProviderId=nil
return v
end

local function DecompileScriptSource(t,u,v,w)
v=v or c.generation
w=w or c.clientId
local x
if not u then
u,x=PrepareScriptForMapping(t,true,v,w)
end
if not u then
return nil,x or"Failed to prepare script for decompile.",nil,nil
end

if type(u.source)=="string"and u.source~=""then
return u.source,nil,u.scriptHash,u
end
if u.useDirectBuiltin==true then
local y=u.forceDirectBuiltinRetry==true or
j.CanAttemptBuiltIn(
u,
r.blockedBuiltinUntil,
os.clock()
)
if y then
u.retryProviderId=nil
u.forceDirectBuiltinRetry=nil
u.initialProviderId=u.initialProviderId or"builtin"
j.MarkBuiltInAttempted(u)
local z,A,B,C=TryBuiltInDecompile(t)
if z then
ReportBuiltInDecompileSuccess(A,v,w)
if u.scriptHash then
RememberScriptSourceForHash(u.scriptHash,z)
end
return z,nil,u.scriptHash,u
end

j.DisableBuiltIn(u)
ReportBuiltInDecompileFailure(B,A,C,v,w)
end
local z,A=k.MaterializeServerFallback(u,function()
return ReadScriptBytecode(t)
end)
if not z then
return nil,A,u.scriptHash,u
end
end

if type(u.bytecode)~="string"then
return nil,"Prepared script is missing bytecode.",u.scriptHash,u
end

local y=TakeRetryServerOptions(
u,
if u.builtinDisabled==true then{disabledProviders={"builtin"}}else nil
)
local z,A,B,C=RequestServerDecompile(
u.bytecode,
y,
v,
w
)
if not u.initialProviderId and type(C)=="string"then
u.initialProviderId=C
end
if B then
local D=j.CanAttemptBuiltIn(
u,
r.blockedBuiltinUntil,
os.clock()
)
if D then
j.MarkBuiltInAttempted(u)
local E,F,G,H=TryBuiltInDecompile(t)
if E then
ReportBuiltInDecompileSuccess(F,v,w)
z,A=RequestServerDecompile(u.bytecode,BuildServerOptions(u,{
requestedProvider="builtin",
builtinSource=E,
builtinLatencyMs=F,
}),v,w)
else
j.DisableBuiltIn(u)
ReportBuiltInDecompileFailure(G,F,H,v,w)
z,A=RequestServerDecompile(u.bytecode,BuildServerOptions(u,{
disabledProviders={"builtin"},
}),v,w)
end
else
j.DisableBuiltIn(u)
z,A=RequestServerDecompile(u.bytecode,BuildServerOptions(u,{
disabledProviders={"builtin"},
}),v,w)
end
end
if not z then
return nil,A,u.scriptHash,u
end

if u.scriptHash then
RememberScriptSourceForHash(u.scriptHash,z)
end
return z,nil,u.scriptHash,u
end

local function ResetDecompilerClient()
r.providerId=nil
r.expiresAt=0
r.refreshToken=nil
r.blockedBuiltinUntil=0
s.startedAt=nil
s.lastAt=nil
s.samples=0
s.lastReportAt=0
s.revision=0
end

return{
DecompileScriptSource=DecompileScriptSource,
FetchCachedScriptSources=FetchCachedScriptSources,
GetScriptHashForInstance=GetScriptHashForInstance,
PrepareScriptForMapping=PrepareScriptForMapping,
RefreshDecompilerPlan=RefreshDecompilerPlan,
ResetDecompilerClient=ResetDecompilerClient,
TakeRetryServerOptions=TakeRetryServerOptions,
}
end end function a.l():typeof(__modImpl())local b=a.cache.l if not b then b={c=__modImpl()}a.cache.l=b end return b.c end end do local function __modImpl()

return function(b)
local c=b.ScriptMappingPipeline
local d=b.WorkerPool
local e=b.UploadSession
local f=b.GenerateSessionGuid
local g=b.CoreGui
local h=b.CorePackages
local i=b.ScriptContext
local j=b.getnilinstances
local k=b.WorkerCount
local l=b.Concurrency
local m=b.JobStatus
local n=b.FailedResync
local o=b.UploadClient
local p=b.DecompilerClient
local q=o.EnqueueScriptSourceUpload
local r=o.IsScriptMappingTransportReady
local s=o.ResetScriptSourceUploadQueue
local t=p.DecompileScriptSource
local u=p.FetchCachedScriptSources
local v=p.GetScriptHashForInstance
local w=p.PrepareScriptForMapping
local x=p.RefreshDecompilerPlan
local y=p.ResetDecompilerClient
local z=4
local A=8
local B=256
local C

local function PublishCurrentMappingStatus()
m:Publish()
end

local function RemoveScriptFromMapping(D,E)
local F=c.jobs[D]
if E~=c.generation or not F or F.state=="removed"then return end

c.instances[D]=nil
c:SetJobState(F,"removed")
F.script=nil
F.prepared=nil
q{
kind="remove",
debugId=D,
generation=E,
attempts=0,
}
end

local function AttachScriptToMappingJob(D,E)
D.script=E
c.instances[D.debugId]=E
if D.destroyingConnection then return end
local F=D.generation
D.destroyingConnection=E.Destroying:Once(function()
RemoveScriptFromMapping(D.debugId,F)
end)
end

local function TrackScriptForMapping(D)
return c:TrackJob(D)~=nil
end

local function DeferScriptMappingUntilTransport(D,E,F,G)
local H=G or D:GetDebugId()
local I=c.jobs[H]
if F~=c.generation or not I then return end
if I.state=="mapped"or I.state=="failed"or I.state=="removed"then return end

c:SetJobState(I,"deferred")
AttachScriptToMappingJob(I,D)
I.prepared=E
end

local function RetryScriptMapping(D,E,F,G,H)
local I=H or D:GetDebugId()
local J=c.jobs[I]
if F~=c.generation or not J then return end
if J.state=="mapped"or J.state=="failed"or J.state=="removed"then return end
if string.find(tostring(G),"Timed out",1,true)then
l:Reduce()
end

J.mappingAttempts=(J.mappingAttempts or 0)+1
if J.mappingAttempts>=z then
m:MarkFailed(I,G or"Failed to prepare or decompile script source.")
return
end

c:SetJobState(J,"queued")
AttachScriptToMappingJob(J,D)
J.prepared=E
local K=math.min(2^math.max(0,J.mappingAttempts-1),A)
task.delay(K,function()
if F~=c.generation or J.generation~=F then return end
if J.state~="queued"then return end
if not r(c.clientId)then
DeferScriptMappingUntilTransport(D,E,F,I)
return
end

c.workers:QueueOperation(D,E,F,I)
end)
end

local function QueueMappedScriptSource(D,E,F,G,H)
local I=H or D:GetDebugId()
local J=c.jobs[I]
if not J then
TrackScriptForMapping(I)
J=c.jobs[I]
elseif J.state=="failed"then
TrackScriptForMapping(I)
elseif J.state=="mapped"or J.state=="awaiting_upload"or J.state=="removed"then
return false
end

local K=D:GetFullName()
AttachScriptToMappingJob(J,D)

c:SetJobState(J,"awaiting_upload")
q{
kind="source",
debugId=I,
path=K,
source=E,
scriptHash=F,
attempts=0,
generation=G,
}
return true
end

local function MapScriptSource(D,E,F,G)
if F~=c.generation then return end

local H=G or D:GetDebugId()
local I=c.jobs[H]
if not I or I.state~="queued"then return end
if not r(c.clientId)then
DeferScriptMappingUntilTransport(D,E,F,H)
return
end
if not c:TryStartMapping(I)then return end

while c.upload.bytes>=o.UploadQueueMaxBytes do
if F~=c.generation then return end
if not r(c.clientId)then
DeferScriptMappingUntilTransport(D,E,F,H)
return
end
task.wait(0.05)
end

AttachScriptToMappingJob(I,D)
local J=c.clientId
if not E then
local K
E,K=w(
D,
true,
F,
J,
I.initialProviderId
)
if not E then
RetryScriptMapping(D,nil,F,K,H)
return
end
end
I.prepared=E
local K,L,M,N=t(
D,
E,
F,
J
)
I.prepared=N
if not I.initialProviderId and N then
I.initialProviderId=N.initialProviderId
end
if not K then
RetryScriptMapping(D,N,F,L,H)
return
end
if F~=c.generation then return end
if c.jobs[H]~=I then return end
if I.state=="mapped"or I.state=="failed"or I.state=="removed"then return end
I.mappingAttempts=0
l:RecordSuccess()

QueueMappedScriptSource(D,K,M,F,H)
end

C=function(D,E,F,G,H)
if G~=c.generation or type(H)~="string"then return end
RetryScriptMapping(E,F,G,tostring(D),H)
end

c.workers=d.new{
MaxConcurrent=k,
MainCallback=MapScriptSource,
OnError=C,
}

local function GetScriptByDebugId(D)
local E=c.instances[D]
if E then
return E
end

for F,G in game:QueryDescendants"LuaSourceContainer"do
if G:IsA"Script"and G.RunContext==Enum.RunContext.Server then continue end
if G:GetDebugId()~=D then continue end

c.instances[D]=G
return G
end

for F,G in j()do
if not G:IsA"LuaSourceContainer"then continue end

if G:IsA"Script"and G.RunContext~=Enum.RunContext.Client then continue end
if G:GetDebugId()~=D then continue end

c.instances[D]=G
return G
end

return nil
end

local function RetryFailedScripts()
if not r(c.clientId)then return end

n:ProcessDue(function(D)
local E=GetScriptByDebugId(D.debugId)
if not E then
n:Defer(D)
return
end
if not n:Claim(D)then return end

AttachScriptToMappingJob(D,E)
c.workers:QueueOperation(
E,
nil,
D.generation,
D.debugId
)
end,function(D,E)
if D.state=="failed"then
n:Defer(D)
else
m:MarkFailed(
D.debugId,
"Failed to run periodic resync: "..tostring(E)
)
end
end)
end

local function StartFailedScriptResync()
n:Start(RetryFailedScripts)
end

local function IsCandidateScriptForMapping(D)
local E=(
D:IsA"Script"and(
D.RunContext==Enum.RunContext.Server or
D.RunContext==Enum.RunContext.Legacy
)
)
if E then return false end

local F=(
D.RobloxLocked or
D:IsDescendantOf(g)or
D:IsDescendantOf(h)or
D:IsDescendantOf(i)
)
if F then return false end

local G=D:GetDebugId()
if c.jobs[G]then return false end

return true
end

local function QueueScriptForMapping(D,E)
local F=D:GetDebugId()
if not TrackScriptForMapping(F)then return end
AttachScriptToMappingJob(c.jobs[F],D)

m:Publish()
local G=c.generation
if r(c.clientId)then
c.workers:QueueOperation(D,E,G,F)
else
DeferScriptMappingUntilTransport(D,E,G,F)
end
end

local function ResumeDeferredScriptMappings()
if not r(c.clientId)then return end

for D,E in c.jobs do
if E.generation==c.generation and E.state=="deferred"then
c:SetJobState(E,"queued")
c.workers:QueueOperation(E.script,E.prepared,E.generation,D)
end
end
end

local function StartScriptMapping(D)
if not r(D)then return end

c.clientId=D
x(true,c.generation,D)

if not c.descendantConnection then
c.descendantConnection=game.DescendantAdded:Connect(function(E)
if not E:IsA"LuaSourceContainer"then
return
end

if not IsCandidateScriptForMapping(E)then return end
QueueScriptForMapping(E)
end)
end

if c.initialScanRunning or c.initialScanFinished then return end
c.initialScanRunning=true
local E=c.generation

task.spawn(function()
local F={}
local G=false local
H=pcall(function()
local H={
game:QueryDescendants"LuaSourceContainer",
j()
}
local I={}

for J,K in H do
for L,M in K do
if E~=c.generation then return end
local N,O=pcall(function()
if not M:IsA"LuaSourceContainer"then return nil end
if not IsCandidateScriptForMapping(M)then return nil end
return M:GetDebugId()
end)
if not N then
continue
end
if not O then continue end
if I[O]then continue end
I[O]=true
if not TrackScriptForMapping(O)then continue end
AttachScriptToMappingJob(c.jobs[O],M)
table.insert(F,{script=M,debugId=O})
end
end

m:Publish()

local J={}
local K={}
local function flushPreparedScripts()
u(D,J)
for L,M in K do
if E~=c.generation then return end
if r(D)then
c.workers:QueueOperation(M.script,nil,E,M.debugId)
else
DeferScriptMappingUntilTransport(M.script,nil,E,M.debugId)
end
end
table.clear(J)
table.clear(K)
end

for L,M in F do
if E~=c.generation then return end
local N=v(M.script)
if N then table.insert(J,N)end
table.insert(K,M)

if#K>=B then
flushPreparedScripts()
end
if L%250==0 then task.wait()end
end
flushPreparedScripts()

G=true
end)

if E~=c.generation then return end
c.initialScanRunning=false
if H and G then
c.initialScanFinished=true
c.stateVersion+=1
PublishCurrentMappingStatus()
return
end

for I,J in F do
local K=c.jobs[J.debugId]
if c:CanDeferScanJob(K,E)then
local L,M=pcall(
DeferScriptMappingUntilTransport,
J.script,
K.prepared,
E,
J.debugId
)
if not L then
local N,O=pcall(
RetryScriptMapping,
J.script,
K.prepared,
E,
tostring(M),
J.debugId
)
if not N then
m:MarkFailed(
J.debugId,
"Scan recovery failed: "..tostring(O),
false
)
end
end
end
end
task.delay(1,function()
ResumeDeferredScriptMappings()
StartScriptMapping(D)
end)
end)
end

local function ResetScriptMappingState(D)
local E=c.descendantConnection
local F=c.generation+1
local G=e.new(
f(),
DateTime.now().UnixTimestampMillis,
F
)
c:Reset(D,G)
y()

if E then
E:Disconnect()
c.descendantConnection=nil
end

if c.workers then
c.workers:SetMaxConcurrent(c.currentWorkers)
c.workers:Reset()
end

s()
end

return{
DecompileScriptSource=t,
GetScriptByDebugId=GetScriptByDebugId,
QueueMappedScriptSource=QueueMappedScriptSource,
ResetScriptMappingState=ResetScriptMappingState,
ResumeDeferredScriptMappings=ResumeDeferredScriptMappings,
StartFailedScriptResync=StartFailedScriptResync,
StartScriptMapping=StartScriptMapping,
}
end end function a.m():typeof(__modImpl())local b=a.cache.m if not b then b={c=__modImpl()}a.cache.m=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.LogService

c:BindToType("execute",function(e)
task.defer(function()
setthreadidentity(8)
loadstring(e.source)()
end)
end)

c:BindToTypeRaw("get-console-output",function(e)
local f=math.max(1,math.min(tonumber(e.limit)or 20,200))
local g=e.logsOrder or"NewestFirst"
local h=e.filter
local i=typeof(h)=="string"and h~=""
local j=e.summaryOnly==true

local k=d:GetLogHistory()
local l={}
local m=0
local n={}

local function matchesFilter(o)
if not i then return true end
return string.find(o.message,h,1,true)~=nil
end

local o=500
local function formatLogMessage(p)
local q=tostring(p or"")
if#q>o then
q=string.sub(q,1,o)
.."…(+"..(#q-o).." chars omitted)"
end
return q
end

if g=="NewestFirst"then
for p=#k,1,-1 do
local q=k[p]
if not matchesFilter(q)then continue end

m+=1
local r=q.messageType and q.messageType.Name or"Unknown"
n[r]=(n[r]or 0)+1
if#l<f then
table.insert(l,q)
end
end
else
for p,q in k do
if not matchesFilter(q)then continue end

m+=1
local r=q.messageType and q.messageType.Name or"Unknown"
n[r]=(n[r]or 0)+1
if#l<f then
table.insert(l,q)
end
end
end

local p={}
if j then
table.insert(p,string.format("Matched %d logs.",m))
for q,r in n do
table.insert(p,string.format("%s: %d",q,r))
end
return table.concat(p,"\n")
end

table.insert(p,string.format("Displaying %d/%d logs:",#l,m))

for q,r in l do
table.insert(p,string.format(
"[%s t=%s] %s",
r.messageType.Name,tostring(r.timestamp),
formatLogMessage(r.message)
))
end

return table.concat(p,"\n")
end)

c:BindToType("get-data-by-code",function(e)
setthreadidentity(8)
local f=table.pack(loadstring(e.source)())

return f
end)
end end function a.n():typeof(__modImpl())local b=a.cache.n if not b then b={c=__modImpl()}a.cache.n=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.ScriptMappingPipeline
local e=b.GetScriptByDebugId
local f=b.DecompileScriptSource
local g=b.QueueMappedScriptSource

c:BindToTypeRaw("get-script-content",function(h)
local i
local j

if h.debugId then
j=e(h.debugId)
assert(j,"No live script instance found for ScriptProxy with DebugId: "..tostring(h.debugId))
else
setthreadidentity(8)
j=loadstring(h.source)()

assert(typeof(j)=="Instance","Script instance is not an instance.")
assert(j:IsA"LuaSourceContainer","Script instance is not a LuaSourceContainer (Script, LocalScript, or ModuleScript).")
assert(not(j:IsA"Script"and j.RunContext==Enum.RunContext.Server),"Script instance is a Server Script.")
end

local k
local l
i,l,k=f(
j,
nil,
d.generation,
d.clientId
)

if not i and j then
local m,n=pcall(function()return j.Source end)
if m and type(n)=="string"and n~=""then
i=n
l=nil
end
end

if not i and j and type(getscriptbytecode)=="function"then
local m,n=pcall(function()return getscriptbytecode(j)end)
if m and type(n)=="string"and#n>0 then
i="-- Bytecode (decompile unavailable). Length: "..#n.." bytes\n"..n
l=nil
end
end

assert(i,"Failed to decompile script. "..tostring(l or"No decompile function or script source available on this executor."))

local m=j:GetDebugId()
local n=d.jobs[m]
if d.clientId and(not n or n.state~="mapped")then
g(
j,
i,
k,
d.generation,
m
)
end

local o={}
local p=1
local q=#i
while p<=q do
local r=i:find("\n",p,true)
if r then
table.insert(o,i:sub(p,r-1))
p=r+1
else
table.insert(o,i:sub(p))
break
end
end

local r=#o
local s=math.max(1,math.min(tonumber(h.maxLines)or 200,2000))
local t=h.startLine and math.max(1,math.min(h.startLine,r))or 1
local u=h.endLine and math.max(t,math.min(h.endLine,r))or r
local v=math.min(u,t+s-1)

local w={}
for x=t,v do
table.insert(w,o[x])
end

local x=""
if v<u then
x="\n-- Output truncated to "..s.." lines. Rerun with startLine="..(v+1).." or a tighter range to continue."
end

return"-- Lines "..t.."-"..v.." of "..r.."\n"..table.concat(w,"\n")..x
end)
end end function a.o():typeof(__modImpl())local b=a.cache.o if not b then b={c=__modImpl()}a.cache.o=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.MarketplaceService
local e=b.RobloxReplicatedStorage

c:BindToType("search-instances",function(f)
local g=loadstring("return "..f.root)()
local h=g:QueryDescendants(f.selector)

local i=math.max(1,math.min(tonumber(f.limit)or 20,100))
local j={}

for k,l in h do
if k>i then break end

local m=l.Name
pcall(function()m=l:GetFullName()end)

table.insert(j,{
Name=l.Name,
ClassName=l.ClassName,
Path=m,
DebugId=l:GetDebugId()
})
end

return{
count=#h,
limited=#h>i,
results=j
}
end)

c:BindToType("get-game-info",function(f)
local g=d:GetProductInfo(game.PlaceId)
local h=game.Players.LocalPlayer

local i
pcall(function()
i=e.GetServerType:InvokeServer()
end)

local j={
PlaceId=game.PlaceId,
GameId=game.GameId,
PlaceVersion=game.PlaceVersion,
PlaceName=g.Name,
Creator=g.Creator.Name,
CreatorType=tostring(g.Creator.CreatorType),
CreatorId=g.Creator.CreatorTargetId,
JobId=game.JobId,
ServerType=i,
LocalPlayer=h and{
Name=h.Name,
UserId=h.UserId,
DisplayName=h.DisplayName,
AccountAge=h.AccountAge,
Team=h.Team and h.Team.Name or nil,
}or nil,
Workspace={
ChildCount=#game.Workspace:GetChildren(),
CameraSubject=game.Workspace.CurrentCamera and tostring(game.Workspace.CurrentCamera.CameraSubject)or nil,
},
PlayerCount=#game.Players:GetPlayers(),
MaxPlayers=game.Players.MaxPlayers,
IsStudio=game:GetService"RunService":IsStudio(),
}

if f.includeDescription==true then
j.PlaceDescription=g.Description
end

return j
end)

c:BindToType("get-descendants-tree",function(f)
local g=loadstring("return "..f.root)()
assert(typeof(g)=="Instance","Root path did not resolve to a valid Instance.")

local h=math.max(0,math.min(tonumber(f.maxDepth)or 2,5))
local i=math.max(1,math.min(tonumber(f.maxChildren)or 20,30))
local j=f.classFilter or""
local k=j~=""
local l=f.summaryOnly==true
local m=300
local n=m
local o=false

if l then
local p={}
local q=0
local r=0

local function walk(s,t)
if t>h then
return
end

for u,v in s:GetChildren()do
q+=1
if not k or v:IsA(j)then
r+=1
p[v.ClassName]=(p[v.ClassName]or 0)+1
end
if t<h then
walk(v,t+1)
end
end
end

walk(g,1)

return{
Root={
Name=g.Name,
ClassName=g.ClassName,
ChildCount=#g:GetChildren(),
},
MaxDepth=h,
ClassFilter=if k then j else nil,
VisitedDescendants=q,
MatchedDescendants=r,
ClassCounts=p,
}
end

local function buildTree(p,q)
if q>h then
return nil
end

local r=p:GetChildren()
local s={}
local t=0
local u=#r

for v,w in r do
if t>=i then break end
if n<=0 then
o=true
break
end

if k and not w:IsA(j)then
if q<h then
local x=buildTree(w,q+1)
if x and x.Children and#x.Children>0 then
table.insert(s,x)
t+=1
end
end
continue
end

n-=1

local x={
Name=w.Name,
ClassName=w.ClassName,
ChildCount=#w:GetChildren()
}

if q<h and x.ChildCount>0 then
local y=buildTree(w,q+1)
if y then
x.Children=y.Children
end
end

table.insert(s,x)
t+=1
end

return{
Name=p.Name,
ClassName=p.ClassName,
ChildCount=u,
TruncatedAt=if t<u then t else nil,
Children=s
}
end

local p=buildTree(g,0)
if o and typeof(p)=="table"then
p.Note="Output capped at "..m.." nodes. Narrow with classFilter, lower maxDepth, or summaryOnly=true."
end
return p
end)
end end function a.p():typeof(__modImpl())local b=a.cache.p if not b then b={c=__modImpl()}a.cache.p=b end return b.c end end do local function __modImpl()

return function(b,c)
c:BindToType("ensure-remote-spy",function(d)

if getgenv().MCP_CustomRemoteSpy then
return{
status="ready",
mode=getgenv().MCP_CustomRemoteSpy.type or"custom",
message="Custom remote spy is active.",
}
end
local e=getgenv().MCP_RemoteMonitor
if e then
return{status="ready",message="Remote Monitor is ready."}
end
getgenv().MCP_RemoteMonitor={
startedAt=os.time(),
scans=0,
lastScanAt=nil,
}
return{status="ready",message="Read-only Remote Monitor is ready."}
end)

c:BindToType("get-remote-spy-logs",function(d)
local e=d.remoteNameFilter or""
local f=math.max(1,math.min(tonumber(d.limit)or 10,100))
local g=e~=""
local h=d.summaryOnly~=false
local i=math.min(tonumber(d.maxCallsPerRemote)or 1,20)


local j=getgenv().MCP_CustomRemoteSpy
if j and type(j.getLogs)=="function"then
local k,l=pcall(j.getLogs,d)
if k and l then return l end
end


local k=getgenv().Hydroxide
if k then
local l=k.remotes or k.Remotes
if l then
local m={}
for n,o in pairs(l)do
if#m>=f then break end
local p,q=pcall(function()return n.Name end)
if not p then q="unknown"end
if not g or string.find(string.lower(tostring(q)),string.lower(e),1,true)then
local r,s=pcall(function()return n:GetFullName()end)
local t
if not h and type(o)=="table"then
t={}
for u=math.max(1,#o-i+1),#o do
table.insert(t,o[u])
end
end
table.insert(m,{
RemoteName=tostring(q),
RemoteClass=r and n.ClassName or"RemoteEvent",
Direction="Outgoing",
Method="hydroxide",
TotalCalls=type(o)=="table"and#o or 0,
Ignored=false,
Blocked=false,
RecentCalls=t,
Path=r and s or tostring(q),
})
end
end
return{count=#m,results=m,mode="hydroxide",message="Hydroxide remote spy data."}
end
end


local l=getgenv().RemoteSpy or getgenv().RS or getgenv().RemoteSpyLogs
if l then
local m=l.Logs or l.logs or l.Remotes or l.remotes
if m and type(m)=="table"then
local n={}
for o,p in ipairs(m)do
if#n>=f then break end
local q=p.Name or p.RemoteName or p.name or"unknown"
if not g or string.find(string.lower(tostring(q)),string.lower(e),1,true)then
local r
if not h then
r=p.Args or p.arguments
end
table.insert(n,{
RemoteName=tostring(q),
RemoteClass=p.ClassName or p.Class or"RemoteEvent",
Direction=p.Direction or p.Type or"unknown",
Method="generic_spy",
TotalCalls=p.TotalCalls or p.Calls or 1,
Ignored=p.Ignored or false,
Blocked=p.Blocked or false,
RecentCalls=r,
Path=p.Path or p.FullName or tostring(q),
})
end
end
return{count=#n,results=n,mode="generic_spy",message="Generic remote spy data."}
end
end


local m=getgenv().MCP_RemoteMonitor
if m then
local n={}
local function scanRemotes(o,p)
if#n>=f*3 then return end
if p>5 then return end
for q,r in o:GetChildren()do
if#n>=f*3 then break end
if r:IsA"RemoteEvent"or r:IsA"RemoteFunction"or r:IsA"UnreliableRemoteEvent"then
local s=r.Name
if not g or string.find(string.lower(s),string.lower(e),1,true)then
local t=""
pcall(function()t=r:GetFullName()end)
table.insert(n,{
RemoteName=s,
RemoteClass=r.ClassName,
Direction="unknown",
Method="basic_mode",
TotalCalls=0,
Ignored=false,
Blocked=false,
RecentCalls=nil,
Path=t,
})
end
end
scanRemotes(r,p+1)
end
end

for o,p in{"ReplicatedStorage","Workspace","Players"}do
pcall(function()
scanRemotes(game:GetService(p),0)
end)
end

if#n>f then
local o={}
for p=1,f do o[p]=n[p]end
n=o
end

m.scans+=1
m.lastScanAt=os.time()
return{
count=#n,
results=n,
mode="inventory",
message="Read-only remote inventory. Call telemetry is unavailable on this executor."
}
end
error"Remote Monitor is not initialised. Call ensure-remote-spy first."
end)
end end function a.q():typeof(__modImpl())local b=a.cache.q if not b then b={c=__modImpl()}a.cache.q=b end return b.c end end do local function __modImpl()

local b="https://gitlab.com/upio/cobalt/-/releases/permalink/latest/downloads/Cobalt.luau"

return function(c,d)
d:BindToType("clear-remote-spy-logs",function(e)

if getgenv().CobaltInitialized then
local f=getgenv().Cobalt
if f and f.shared and f.shared.ClearLogs then
pcall(f.shared.ClearLogs)
return{status="ok",message="Cobalt logs cleared."}
end
return{status="no_op",message="Cobalt is active but ClearLogs not accessible."}
end

local f=getgenv().MCP_CustomRemoteSpy
if f and type(f.clear)=="function"then
pcall(f.clear)
return{status="ok",message="Custom remote spy logs cleared."}
end
if getgenv().MCP_RemoteMonitor then
return{status="no_op",message="Read-only Remote Monitor has no stored call payloads to clear."}
end
error"Remote Monitor is not initialised. Call ensure-remote-spy first."
end)

d:BindToType("remote-spy",function(e)
d.Callbacks["ensure-remote-spy"]{}

local f=e.operation

if f=="status"then
if getgenv().CobaltInitialized then
local g=getgenv().Cobalt
local h,i=0,0
if g and g.shared and g.shared.Logs then
for j in pairs(g.shared.Logs.Outgoing or{})do h+=1 end
for j in pairs(g.shared.Logs.Incoming or{})do i+=1 end
end
return{
status="ready",
mode="cobalt",
outgoingRemotes=h,
incomingRemotes=i,
message="Cobalt remote spy is active.",
}
end
local g=getgenv().MCP_CustomRemoteSpy
if g then
local h=g.type or"custom"
local i={}
if type(g.status)=="function"then
pcall(function()i=g.status()or{}end)
end
return{
status="ready",
mode=h,
scans=i.scans or 0,
lastScanAt=i.lastScanAt or nil,
message="Custom remote spy ("..h..") is active.",
}
end
if getgenv().Hydroxide then
return{status="ready",mode="hydroxide",scans=0,lastScanAt=nil,message="Hydroxide remote spy detected."}
end
if getgenv().RemoteSpy or getgenv().RS then
return{status="ready",mode="generic_spy",scans=0,lastScanAt=nil,message="Generic remote spy detected."}
end
local h=getgenv().MCP_RemoteMonitor
return{
status=h and"ready"or"unavailable",
mode="read_only_inventory",
scans=h and h.scans or 0,
lastScanAt=h and h.lastScanAt or nil,
message="Remote Monitor lists public Remote instances without intercepting or changing game traffic.",
}

elseif f=="list"then
return d.Callbacks["get-remote-spy-logs"]{
direction=e.direction,
remoteNameFilter=e.nameFilter,
limit=e.limit,
maxCallsPerRemote=e.maxCallsPerRemote,
summaryOnly=e.summaryOnly,
}

elseif f=="clear"then
return d.Callbacks["clear-remote-spy-logs"]{}

elseif f=="inject"then
local g=e.preset
local h=e.url
local i=e.source


if g=="cobalt"then
h=b
end


if h and not i then
local j,k=pcall(function()
setthreadidentity(8)
return game:HttpGet(h)
end)
if not j then
return{status="error",message="HttpGet failed for '"..tostring(h).."': "..tostring(k)}
end
i=k
end

if type(i)~="string"or i==""then
error"inject requires 'source', 'url', or 'preset'."
end


getgenv().MCP_CustomRemoteSpy=nil

local j,k=pcall(function()
setthreadidentity(8)
loadstring(i)()
end)
if not j then
return{status="error",message="Spy script failed to execute: "..tostring(k)}
end


if g=="cobalt"or h==b then
local l=getgenv().CobaltInitialized==true
return{
status=l and"injected"or"loading",
mode="cobalt",
message=l
and"Cobalt remote spy injected and ready."
or"Cobalt is loading. Call status in ~2s to confirm it's ready.",
}
end


local l=getgenv().MCP_CustomRemoteSpy
if l then
return{status="injected",mode=l.type or"custom",message="Custom remote spy injected and active."}
end
if getgenv().CobaltInitialized then
return{status="injected",mode="cobalt",message="Cobalt detected."}
end
if getgenv().Hydroxide then
return{status="injected",mode="hydroxide",message="Script ran — Hydroxide detected."}
end
if getgenv().RemoteSpy or getgenv().RS then
return{status="injected",mode="generic_spy",message="Script ran — generic remote spy detected."}
end
return{
status="injected",
mode="unknown",
message="Script executed. No standard spy interface detected. Use 'list' to verify.",
}
end

error("Invalid remote-spy operation: "..tostring(f))
end)
end end function a.r():typeof(__modImpl())local b=a.cache.r if not b then b={c=__modImpl()}a.cache.r=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.VirtualInputManager

c:BindToType("type-text-box",function(e)
local f=e.path
local g=e.string or e.text
local h=e.enter
local i=e.useKeyPress

local j
if typeof(f)=="string"then
j=loadstring("return "..f)()
else
j=f
end

assert(typeof(j)=="Instance","Path did not resolve to a valid Instance.")
assert(j:IsA"TextBox","Resolved Instance is not a TextBox.")

j:CaptureFocus()
task.wait(0.05)

if i then
local k=pcall(function()
for k=1,#g do
d:SendTextInput(g:sub(k,k),nil,game)
task.wait(0.01)
end
end)

if not k and type(keypress)=="function"then
for l=1,#g do
local m=g:sub(l,l):upper()
local n=m:byte()
if n then
keypress(n)
task.wait(0.01)
if type(keyrelease)=="function"then
keyrelease(n)
end
end
end
end
else
j.Text=g
end

if h then
if i then
if type(keypress)=="function"then
keypress(0x0D)
task.wait(0.01)
if type(keyrelease)=="function"then
keyrelease(0x0D)
end
else
pcall(function()
d:SendKeyEvent(true,Enum.KeyCode.Return,false,game)
task.wait(0.01)
d:SendKeyEvent(false,Enum.KeyCode.Return,false,game)
end)
end
end
j:ReleaseFocus(true)
else
j:ReleaseFocus(false)
end

return{
status="success",
message="Successfully typed into TextBox."
}
end)

c:BindToType("click-button",function(e)
local f=e.path
local g=e.Action or e.action

local h
if typeof(f)=="string"then
h=loadstring("return "..f)()
else
h=f
end

assert(typeof(h)=="Instance","Path did not resolve to a valid Instance.")
assert(h:IsA"GuiButton","Resolved Instance is not a GuiButton (e.g., TextButton or ImageButton).")

local i={"Activated","MouseButton1Down","MouseButton2Down","MouseButton1Click","MouseButton2Click"}
local j="unknown"

if g then
assert(table.find(i,g),"Invalid action provided. Valid actions are: "..table.concat(i,", "))
end

if type(firesignal)=="function"then
j="firesignal"
if g then
firesignal(h[g])
else
for k,l in pairs(i)do
pcall(function()firesignal(h[l])end)
end
end
elseif h.Activate and type(h.Activate)=="function"then
j="Activate"
pcall(function()h:Activate()end)
else
j="VirtualInputManager"
local k,l=pcall(function()
local k=h.AbsolutePosition
local l=h.AbsoluteSize
if k and l then
local m=k.X+l.X/2
local n=k.Y+l.Y/2
pcall(function()
d:SendMouseButton(true,Enum.UserInputType.MouseButton1,Vector2.new(m,n),0,game)
task.wait(0.05)
d:SendMouseButton(false,Enum.UserInputType.MouseButton1,Vector2.new(m,n),0,game)
end)
pcall(function()
d:SendTouchEvent(true,Vector2.new(m,n),0,game)
task.wait(0.05)
d:SendTouchEvent(false,Vector2.new(m,n),0,game)
end)
end
end)
if not k then
error("Failed to click button: "..tostring(l))
end
end

return{
status="success",
message="Successfully clicked Button using method: "..j,
method=j
}
end)
end end function a.s():typeof(__modImpl())local b=a.cache.s if not b then b={c=__modImpl()}a.cache.s=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.HttpService
local e=b.base64_encode

c:BindToTypeRaw("client-screenshot",function(f)
local g=tonumber(f.maxWidth)or 1280
g=math.max(256,math.min(g,2560))

local h=tonumber(f.quality)or 80
h=math.max(20,math.min(h,100))

local i
local j="png"


local k=getgenv and getgenv().MCP_ScreenshotFn
if type(k)=="function"then
local l,m=pcall(k)
if l and type(m)=="string"and#m>0 then
i=m
end
end


local l={screenshot,takescreenshot}
for m,n in ipairs(l)do
if not i and type(n)=="function"then
local o,p=pcall(n)
if o and type(p)=="string"and#p>0 then
i=p
end
end
end


if not i and type(syn)=="table"and type(syn.screenshot)=="function"then
local m,n=pcall(syn.screenshot)
if m and type(n)=="string"and#n>0 then
i=n
end
end


local m={getscreenshot,capturescreen,delta_screenshot}
for n,o in ipairs(m)do
if not i and type(o)=="function"then
local p,q=pcall(o)
if p and type(q)=="string"and#q>0 then
i=q
end
end
end


if not i and type(writefile)=="function"and type(readfile)=="function"then
local n="mcp_screenshot_temp.png"
pcall(function()
local o={screenshot,takescreenshot,getscreenshot,capturescreen}
for p,q in ipairs(o)do
if type(q)=="function"then
local r=q()
if r then
writefile(n,r)
i=readfile(n)
break
end
end
end
end)
pcall(function()
if isfile and isfile(n)then
delfile(n)
end
end)
end


if not i then
local n={"screenshot://capture","vsphone://screenshot","delta://screenshot"}
for o,p in ipairs(n)do
if not i then
local q,r=pcall(function()
if type(http_get)=="function"then
return http_get(p)
end
end)
if q and type(r)=="string"and#r>100 then
i=r
end
end
end
end

if not i then
return d:JSONEncode{
error="Client-side screenshot is not supported by this executor. Set getgenv().MCP_ScreenshotFn = function() return <base64> end before loading the connector to add custom screenshot support.",
success=false
}
end

local n
if i:match"^data:image/"then
n=i
elseif i:match"^[A-Za-z0-9+/=]+$"then
n="data:image/"..j..";base64,"..i
else
n="data:image/"..j..";base64,"..e(i)
end



local o,p=pcall(function()
return d:RequestAsync{
Url="https://pastevoid.lovable.app/api/upload-image",
Method="POST",
Headers={["Content-Type"]="application/json"},
Body=d:JSONEncode{
imageBase64=n,
mimeType="image/"..j,
}
}
end)

if o and p and p.Success then
local q,r=pcall(function()
return d:JSONDecode(p.Body)
end)
if q and r and r.directUrl then
return d:JSONEncode{
imageUrl=r.directUrl,
mimeType="image/"..j,
success=true,
width=g,
source="client-upload"
}
end
end


return d:JSONEncode{
imageBase64=n,
mimeType="image/"..j,
success=true,
width=g,
source="client"
}
end)
end end function a.t():typeof(__modImpl())local b=a.cache.t if not b then b={c=__modImpl()}a.cache.t=b end return b.c end end do local function __modImpl()

local b=game:GetService"Players"
local c=game:GetService"Workspace"

local d={
quest={"quest","mission","objective","task","daily","challenge"},
shop={"shop","store","market","buy","purchase","merchant","vendor"},
collection={"collect","gather","harvest","mine","chop","farm","drop","loot","pickup"},
submit={"submit","turnin","turn_in","deliver","claim","reward","complete"},
teleport={"teleport","portal","warp","travel","fasttravel","fast_travel"},
npc={"npc","dialog","talk","conversation","speaker"},
zone={"zone","area","region","territory","spawn","safe"},
currency={"currency","coin","money","cash","gem","diamond","gold"},
inventory={"inventory","backpack","storage","item","tool","equip"},
upgrade={"upgrade","enhance","enchant","forge","craft","rebirth","prestige"},
pet={"pet","egg","hatch","companion","creature"},
trading={"trade","exchange","swap"},
leaderboard={"leaderboard","ranking","topplayer"},
}

local function safeGetFullName(e)
local f,g=pcall(function()return e:GetFullName()end)
return f and g or tostring(e)
end

return function(e,f)

f:BindToType("get-player-state",function(g)
local h=b.LocalPlayer
if not h then
return{error="No local player found."}
end

local i=h.Character
local j=i and i:FindFirstChildOfClass"Humanoid"
local k=i and i:FindFirstChild"HumanoidRootPart"

local l
local m=h:FindFirstChild"leaderstats"
if m then
l={}
for n,o in m:GetChildren()do
local p
pcall(function()p=o.Value end)
l[o.Name]={value=p,className=o.ClassName}
end
end

local n
pcall(function()
local o=h:GetAttributes()
if next(o)then
n={}
for p,q in o do
n[p]=q
end
end
end)

local o
if h.Backpack then
o={}
for p,q in h.Backpack:GetChildren()do
table.insert(o,{name=q.Name,className=q.ClassName})
end
end

local p
if i then
local q=i:FindFirstChildOfClass"Tool"
if q then p=q.Name end
end

local q={}
for r,s in h:GetChildren()do
if s:IsA"Folder"or s:IsA"Configuration"then
local t={name=s.Name,className=s.ClassName,children={}}
for u,v in s:GetChildren()do
local w
pcall(function()w=v.Value end)
table.insert(t.children,{name=v.Name,className=v.ClassName,value=w})
end
if#t.children>0 then
table.insert(q,t)
end
end
end

local r={}
local s=h:FindFirstChildOfClass"PlayerGui"
if s then
for t,u in s:GetChildren()do
if u:IsA"ScreenGui"then
local v=false
pcall(function()v=u.Enabled end)
if v then
table.insert(r,{name=u.Name,path=safeGetFullName(u),childCount=#u:GetChildren()})
end
end
end
end

local t={}
if k then
local u=k.Position
for v,w in c:GetDescendants()do
if#t>=15 then break end
if w:IsA"BasePart"or w:IsA"Model"then
local x
pcall(function()
if w:IsA"BasePart"then
x=w.Position
elseif w:IsA"Model"and w.PrimaryPart then
x=w.PrimaryPart.Position
end
end)
if x then
local y=(u-x).Magnitude
if y<=50 then
local z=w.Name:lower()
local A=false
for B,C in pairs(d)do
for D,E in ipairs(C)do
if string.find(z,E,1,true)then A=true break end
end
if A then break end
end
local B=false
if w:IsA"Model"then
pcall(function()B=w:FindFirstChildOfClass"Humanoid"~=nil end)
end
if A or B then
table.insert(t,{
name=w.Name,className=w.ClassName,
path=safeGetFullName(w),distance=math.floor(y),
hasHumanoid=B,
})
end
end
end
end
end
end

local u=c.CurrentCamera
local v
if u then
v={subject=nil,cameraType=nil}
pcall(function()
if u.CameraSubject then v.subject=tostring(u.CameraSubject)end
v.cameraType=tostring(u.CameraType)
end)
end

return{
player={
name=h.Name,userId=h.UserId,
displayName=h.DisplayName,accountAge=h.AccountAge,
team=h.Team and h.Team.Name or nil,
},
character=i and{
name=i.Name,
health=j and j.Health or nil,
maxHealth=j and j.MaxHealth or nil,
walkSpeed=j and j.WalkSpeed or nil,
jumpPower=j and j.JumpPower or nil,
state=j and tostring(j:GetState())or nil,
position=k and{
x=math.floor(k.Position.X*10)/10,
y=math.floor(k.Position.Y*10)/10,
z=math.floor(k.Position.Z*10)/10,
}or nil,
}or nil,
leaderstats=l,
attributes=n,
backpack=o,
equippedTool=p,
playerDataFolders=#q>0 and q or nil,
visibleGuis=#r>0 and r or nil,
nearby=#t>0 and t or nil,
camera=v,
}
end)

f:BindToType("get-game-guis",function(g)
local h=b.LocalPlayer
if not h then return{error="No local player found."}end

local i=g.includeHidden==true
local j=math.max(1,math.min(tonumber(g.maxDepth)or 3,6))
local k=math.max(1,math.min(tonumber(g.limit)or 10,30))
local l=g.guiFilter or""

local m=h:FindFirstChildOfClass"PlayerGui"
if not m then return{error="No PlayerGui found."}end

local n={}

for o,p in m:GetChildren()do
if#n>=k then break end
if p:IsA"ScreenGui"then
local q=false
pcall(function()q=p.Enabled end)
if q or i then
if l~=""and not string.find(string.lower(p.Name),string.lower(l),1,true)then
continue
end

local r,s,t,u={},{},{},{}

local function scanChildren(v,w)
if w>j then return end
for x,y in v:GetChildren()do
if#r>=20 and#s>=20 and#t>=10 then break end
if y:IsA"TextButton"or y:IsA"ImageButton"then
local z,A
pcall(function()z=y.AbsolutePosition;A=y.AbsoluteSize end)
table.insert(r,{
name=y.Name,
text=y:IsA"TextButton"and y.Text or nil,
path=safeGetFullName(y),visible=y.Visible,
position=z and{x=math.floor(z.X),y=math.floor(z.Y)}or nil,
size=A and{w=math.floor(A.X),h=math.floor(A.Y)}or nil,
})
elseif y:IsA"TextLabel"and#s<20 then
table.insert(s,{name=y.Name,text=y.Text,path=safeGetFullName(y),visible=y.Visible})
elseif y:IsA"TextBox"and#t<10 then
table.insert(t,{name=y.Name,text=y.Text,placeholderText=y.PlaceholderText,path=safeGetFullName(y),visible=y.Visible})
elseif y:IsA"ImageLabel"and#u<10 then
table.insert(u,{name=y.Name,path=safeGetFullName(y),visible=y.Visible})
end
scanChildren(y,w+1)
end
end
scanChildren(p,0)

table.insert(n,{
name=p.Name,path=safeGetFullName(p),enabled=q,childCount=#p:GetChildren(),
buttons=#r>0 and r or nil,
labels=#s>0 and s or nil,
textBoxes=#t>0 and t or nil,
images=#u>0 and u or nil,
})
end
end
end

return{count=#n,results=n}
end)

f:BindToTypeRaw("describe-screen",function(g)
local h=math.max(5,math.min(tonumber(g.maxItems)or 40,120))
local i={}
local function add(j)table.insert(i,j)end

local j=c.CurrentCamera
local k,l=1280,720
if j then
pcall(function()k=j.ViewportSize.X;l=j.ViewportSize.Y end)
if k<=0 then k=1280 end
if l<=0 then l=720 end
end

local function quad(m,n)
local o=(m<k/3)and"left"or(m>k*2/3)and"right"or"center"
local p=(n<l/3)and"top"or(n>l*2/3)and"bottom"or"middle"
if p=="middle"and o=="center"then return"center"end
return p.."-"..o
end

add(string.format("SCREEN %dx%d (text view - executor cannot capture pixels)",math.floor(k),math.floor(l)))

local m=b.LocalPlayer
local n
if m then
local o={}
local p=m.Character
if p then
local q=p:FindFirstChildOfClass"Humanoid"
if q then
table.insert(o,string.format("HP %d/%d",math.floor(q.Health),math.floor(q.MaxHealth)))
table.insert(o,string.format("walkspeed %d",math.floor(q.WalkSpeed)))
end
n=p:FindFirstChild"HumanoidRootPart"
if n then
local r=n.Position
table.insert(o,string.format("pos (%d, %d, %d)",math.floor(r.X),math.floor(r.Y),math.floor(r.Z)))
end
local r=p:FindFirstChildOfClass"Tool"
if r then table.insert(o,string.format("tool %q",r.Name))end
end
local q=m:FindFirstChild"leaderstats"
if q then
for r,s in q:GetChildren()do
local t,u=pcall(function()return s.Value end)
if t then table.insert(o,string.format("%s=%s",s.Name,tostring(u)))end
end
end
if#o>0 then add("HUD: "..table.concat(o,", "))end
end

local o={}
if m then
local p=m:FindFirstChildOfClass"PlayerGui"
if p then
local function scan(q,r)
if r>6 or#o>=h then return end
for s,t in q:GetChildren()do
if#o>=h then break end
local u=true
pcall(function()u=t.Visible end)
if u then
local v,w
if t:IsA"TextButton"then v="Button";w=t.Text
elseif t:IsA"ImageButton"then v="ImageButton"
elseif t:IsA"TextLabel"then v="Label";w=t.Text
elseif t:IsA"TextBox"then v="TextBox";w=(t.Text~=""and t.Text)or t.PlaceholderText
end
if v then
local x=""
pcall(function()
local y,z=t.AbsolutePosition,t.AbsoluteSize
if z.X>0 and z.Y>0 then
local A,B=y.X+z.X/2,y.Y+z.Y/2
if A>=0 and B>=0 and A<=k and B<=l then
x=" @ "..quad(A,B)
else
x=" @ offscreen"
end
end
end)
local y=(w and w~="")and(" "..string.format("%q",string.sub(w,1,40)))or""
table.insert(o,string.format("[%s]%s%s",v,y,x))
end
end
scan(t,r+1)
end
end
for q,r in p:GetChildren()do
if r:IsA"ScreenGui"then
local s=false
pcall(function()s=r.Enabled end)
if s then scan(r,0)end
end
end
end
end
add""
if#o>0 then
add(string.format("VISIBLE UI (%d):",#o))
for p,q in o do add("  "..q)end
else
add"VISIBLE UI: none detected"
end

local p={}
local q=0
if j then
local r={}
for s,t in b:GetPlayers()do
if t~=m and t.Character then
local u=t.Character:FindFirstChild"HumanoidRootPart"
if u then table.insert(r,{name=t.Name,hrp=u,kind="Player"})end
end
end
local s=0
local t=m and m.Character
for u,v in c:GetChildren()do
if s>=300 then break end
s=s+1
if v:IsA"Model"and v~=t then
local w=v:FindFirstChildOfClass"Humanoid"
if w then
local x=v:FindFirstChild"HumanoidRootPart"or v.PrimaryPart
if x then table.insert(r,{name=v.Name,hrp=x,kind="NPC"})end
end
end
end
for u,v in r do
if#p>=h then break end
local w,x,y=pcall(function()
local w,x=j:WorldToViewportPoint(v.hrp.Position)
return w,x
end)
if w and x then
local z=n and math.floor((v.hrp.Position-n.Position).Magnitude)or-1
if y and x.Z>0 then
table.insert(p,{
s=string.format("%s %q%s @ %s",v.kind,v.name,(z>=0 and(" dist "..z)or""),quad(x.X,x.Y)),
d=z,
})
else
q=q+1
end
end
end
table.sort(p,function(u,v)
local w=u.d>=0 and u.d or 1e9
local x=v.d>=0 and v.d or 1e9
return w<x
end)
end
add""
if#p>0 then
add(string.format("ON-SCREEN ENTITIES (%d, nearest first):",#p))
for r,s in p do add("  "..s.s)end
else
add"ON-SCREEN ENTITIES: none"
end
if q>0 then add(string.format("(+%d more entities off-screen)",q))end

return table.concat(i,"\n")
end)

f:BindToType("trace-game-activity",function(g)
local h=math.max(1,math.min(tonumber(g.duration)or 5,30))
local i=b.LocalPlayer
if not i then return{error="No local player found."}end

local function snapshot()
local j=i.Character
local k=j and j:FindFirstChildOfClass"Humanoid"
local l=j and j:FindFirstChild"HumanoidRootPart"

local m,n,o={},{},{}
local p=i:FindFirstChild"leaderstats"
if p then
for q,r in p:GetChildren()do
local s
pcall(function()s=r.Value end)
m[r.Name]=s
end
end
pcall(function()
for q,r in i:GetAttributes()do n[q]=r end
end)
if i.Backpack then
for q,r in i.Backpack:GetChildren()do table.insert(o,r.Name)end
end

local q
if j then
local r=j:FindFirstChildOfClass"Tool"
if r then q=r.Name end
end

local r={}
local s=i:FindFirstChildOfClass"PlayerGui"
if s then
for t,u in s:GetChildren()do
if u:IsA"ScreenGui"then
local v=false
pcall(function()v=u.Enabled end)
if v then table.insert(r,u.Name)end
end
end
end

local t={}
for u,v in i:GetChildren()do
if v:IsA"Folder"then
for w,x in v:GetChildren()do
if x:IsA"ValueBase"then
local y
pcall(function()y=x.Value end)
t[x:GetFullName()]=y
end
end
end
end

local u
if l then
u={x=math.floor(l.Position.X*10)/10,y=math.floor(l.Position.Y*10)/10,z=math.floor(l.Position.Z*10)/10}
end

return{
stats=m,attributes=n,tools=o,equipped=q,
visibleGuis=r,folderValues=t,position=u,
health=k and k.Health or nil,
}
end

local j=snapshot()
task.wait(h)
local k=snapshot()
local l={}

for m,n in j.stats do
local o=k.stats[m]
if n~=o then
table.insert(l,{type="leaderstat",name=m,before=n,after=o})
end
end
for m,n in k.stats do
if j.stats[m]==nil then
table.insert(l,{type="leaderstat",name=m,before=nil,after=n})
end
end

for m,n in j.attributes do
if n~=k.attributes[m]then
table.insert(l,{type="attribute",name=m,before=n,after=k.attributes[m]})
end
end

local m,n={},{}
for o,p in j.tools do m[p]=true end
for o,p in k.tools do n[p]=true end
for o,p in j.tools do if not n[p]then table.insert(l,{type="tool_removed",name=p})end end
for o,p in k.tools do if not m[p]then table.insert(l,{type="tool_added",name=p})end end

if j.equipped~=k.equipped then
table.insert(l,{type="equipped",before=j.equipped,after=k.equipped})
end

local o,p={},{}
for q,r in j.visibleGuis do o[r]=true end
for q,r in k.visibleGuis do p[r]=true end
for q,r in j.visibleGuis do if not p[r]then table.insert(l,{type="gui_hidden",name=r})end end
for q,r in k.visibleGuis do if not o[r]then table.insert(l,{type="gui_shown",name=r})end end

for q,r in j.folderValues do
if r~=k.folderValues[q]then
table.insert(l,{type="data_changed",path=q,before=r,after=k.folderValues[q]})
end
end
for q,r in k.folderValues do
if j.folderValues[q]==nil then
table.insert(l,{type="data_added",path=q,after=r})
end
end

if j.position and k.position then
local q,r,s=k.position.x-j.position.x,k.position.y-j.position.y,k.position.z-j.position.z
local t=math.sqrt(q*q+r*r+s*s)
if t>1 then
table.insert(l,{type="position_change",distance=math.floor(t*10)/10,before=j.position,after=k.position})
end
end

if j.health~=k.health then
table.insert(l,{type="health",before=j.health,after=k.health})
end

local q
local r=getgenv().Cobalt
if r and r.shared and r.shared.Logs then
q={mode="cobalt",outgoing=0,incoming=0}
pcall(function()
for s,t in r.shared.Logs.Outgoing do
if typeof(s)=="Instance"then q.outgoing+=#t.Calls end
end
for s,t in r.shared.Logs.Incoming do
if typeof(s)=="Instance"then q.incoming+=#t.Calls end
end
end)
elseif getgenv().MCP_BasicRemoteSpy then
q={mode="basic",message="Basic remote inventory mode active."}
end

return{duration=h,changes=l,changeCount=#l,remoteActivity=q,before=j,after=k}
end)

f:BindToType("find-game-systems",function(g)
local h=g.keywords or{}
local i=math.max(1,math.min(tonumber(g.limit)or 20,100))
local j=math.max(1,math.min(tonumber(g.maxDepth)or 8,20))

local k={}
if#h==0 then
for l,m in pairs(d)do k[l]=d[l]end
else
for l,m in h do
local n=string.lower(m)
if d[n]then k[n]=d[n]end
end
if next(k)==nil then
for l,m in pairs(d)do k[l]=d[l]end
end
end

local l={}
local m={}

local function checkInstance(n,o)
if o>j then return end
if#l>=i*2 then return end

local p=string.lower(n.Name)
for q,r in k do
for s,t in r do
if string.find(p,t,1,true)then
local u=n:GetDebugId()
if not m[u]then
m[u]=true
local v={}
pcall(function()
if n:IsA"ValueBase"then v.value=n.Value
elseif n:IsA"RemoteEvent"or n:IsA"RemoteFunction"then v.remoteType=n.ClassName
elseif n:IsA"BasePart"or n:IsA"Model"then
local w
if n:IsA"BasePart"then w=n.Position
elseif n.PrimaryPart then w=n.PrimaryPart.Position end
if w then
v.position={x=math.floor(w.X*10)/10,y=math.floor(w.Y*10)/10,z=math.floor(w.Z*10)/10}
end
local x=n:FindFirstChildOfClass"Humanoid"
if x then v.isNPC=true;v.health=x.Health end
elseif n:IsA"ScreenGui"then
v.enabled=n.Enabled;v.childCount=#n:GetChildren()
end
end)
table.insert(l,{
name=n.Name,className=n.ClassName,path=safeGetFullName(n),
category=q,matchedKeyword=t,
extraInfo=next(v)~=nil and v or nil,
})
end
break
end
end
end

for q,r in n:GetChildren()do
if#l>=i*2 then break end
checkInstance(r,o+1)
end
end

local n={
game:GetService"ReplicatedStorage",c,
}
local o=b.LocalPlayer
if o then table.insert(n,o)end

for p,q in n do
pcall(function()checkInstance(q,0)end)
end

if#l>i then
local p={}
for q=1,i do p[q]=l[q]end
l=p
end

local p={}
for q,r in l do
if not p[r.category]then p[r.category]={}end
table.insert(p[r.category],r)
end

return{
count=#l,categories=p,results=l,
availableCategories=(function()
local q={}
for r,s in pairs(d)do table.insert(q,r)end
table.sort(q)
return q
end)(),
}
end)

f:BindToType("get-ai-script-context",function(g)
g=type(g)=="table"and g or{}
local h=type(g.goal)=="string"and string.sub(g.goal,1,500)or""
local i=g.includeUi~=false
local j=g.includeSystems~=false
local k=math.max(5,math.min(tonumber(g.maxUiElements)or 20,40))
local l=math.max(5,math.min(tonumber(g.maxSystems)or 30,60))

local function observe(m,n)
local o=f.Callbacks and f.Callbacks[m]
if type(o)~="function"then
return{error="Observation callback unavailable: "..m}
end
local p,q=pcall(o,n)
if p then return q end
return{error="Observation failed: "..tostring(q)}
end

local m=observe("get-game-info",{includeDescription=false})
local n=observe("get-player-state",{})
local o=i and observe("get-game-guis",{
includeHidden=false,
maxDepth=3,
limit=k,
})or nil
local p=j and observe("find-game-systems",{
limit=l,
})or nil

return{
kind="read-only-ai-script-context",
capturedAt=os.time(),
requestedGoal=h~=""and h or nil,
game=m,
player=n,
interface=o,
systems=p,
authoringGuidance={
"Base script suggestions on the observed names, paths, values, and UI elements in this snapshot.",
"Treat observed instances as evidence, not guarantees: validate availability and type before using them.",
"Prefer a small read-only probe before any game-state-changing action.",
"Do not suggest security, anti-cheat, access-control, or remote-validation bypasses.",
},
}
end)
end end function a.u():typeof(__modImpl())local b=a.cache.u if not b then b={c=__modImpl()}a.cache.u=b end return b.c end end do local function __modImpl()

local b=game:GetService"Players"
local c=game:GetService"Workspace"
game:GetService"RunService"

local d={
"anticheat","anti_cheat","anti-cheat","antihack","anti-hack",
"security","secure","protector","protect",
"detector","detect","validator","validate",
"sanity","flag","flagger","reporter",
"kick","ban","crash","shutdown",
"exploit","hack","cheat","suspect",
"byfron","hyperion","ac_module",
}

local e={
{pattern="Player:Kick",category="kick",severity="high"},
{pattern=":Kick(",category="kick",severity="high"},
{pattern="Ban",category="ban",severity="high"},
{pattern="FireServer",category="remote_report",severity="medium"},
{pattern="InvokeServer",category="remote_report",severity="medium"},
{pattern="WalkSpeed",category="speed_check",severity="medium"},
{pattern="JumpPower",category="jump_check",severity="medium"},
{pattern="HipHeight",category="movement_check",severity="medium"},
{pattern="CFrame",category="position_check",severity="medium"},
{pattern="Magnitude",category="distance_check",severity="medium"},
{pattern="HumanoidRootPart",category="position_check",severity="low"},
{pattern="teleport",category="teleport_check",severity="medium"},
{pattern="noclip",category="noclip_check",severity="medium"},
{pattern="fly",category="fly_check",severity="medium"},
{pattern="speed",category="speed_check",severity="medium"},
{pattern="getgenv",category="executor_detect",severity="high"},
{pattern="hookfunction",category="executor_detect",severity="high"},
{pattern="hookmetamethod",category="executor_detect",severity="high"},
{pattern="identifyexecutor",category="executor_detect",severity="high"},
{pattern="getrenv",category="executor_detect",severity="high"},
{pattern="getgc",category="executor_detect",severity="medium"},
{pattern="getconnections",category="executor_detect",severity="medium"},
{pattern="getloadedmodules",category="executor_detect",severity="medium"},
{pattern="getscripts",category="executor_detect",severity="medium"},
{pattern="debug.getupvalues",category="executor_detect",severity="medium"},
{pattern="getfenv",category="executor_detect",severity="low"},
{pattern="sethiddenproperty",category="executor_detect",severity="medium"},
{pattern="gethiddenproperty",category="executor_detect",severity="medium"},
{pattern="BasePart",category="physics_check",severity="low"},
{pattern="AssemblyLinearVelocity",category="velocity_check",severity="medium"},
{pattern="AssemblyAngularVelocity",category="velocity_check",severity="medium"},
{pattern="RaycastParams",category="raycast_check",severity="low"},
{pattern="GetPropertyChangedSignal",category="property_check",severity="medium"},
{pattern="CharacterAdded",category="character_check",severity="low"},
{pattern="Humanoid.StateChanged",category="state_check",severity="low"},
{pattern="request",category="http_check",severity="high"},
{pattern="HttpPost",category="http_check",severity="high"},
{pattern="HttpGet",category="http_check",severity="high"},
}

local function safeGetFullName(f)
local g,h=pcall(function()return f:GetFullName()end)
return g and h or tostring(f)
end

local function safeDecompile(f)
if type(decompile)=="function"then
local g,h=pcall(decompile,f)
if g and type(h)=="string"and#h>0 then
return h
end
end
local g,h=pcall(function()return f.Source end)
if g and type(h)=="string"and#h>0 then
return h
end
return nil
end

return function(f,g)

g:BindToType("scan-anticheat",function(h)
local i=math.max(5,math.min(tonumber(h.maxScripts)or 30,100))
local j=h.scanSource~=false
local k={
nameMatches={},
sourceMatches={},
remoteReports={},
summary={},
}

local l={}

local function checkName(m,n)
local o=string.lower(m)
for p,q in d do
if string.find(o,q,1,true)then
local r=n:GetDebugId()
if not l[r]then
l[r]=true
local s={}
pcall(function()
if n:IsA"ModuleScript"then
s.scriptType="ModuleScript"
elseif n:IsA"LocalScript"then
s.scriptType="LocalScript"
elseif n:IsA"Script"then
s.scriptType="Script"
elseif n:IsA"RemoteEvent"or n:IsA"RemoteFunction"then
s.remoteType=n.ClassName
elseif n:IsA"BasePart"or n:IsA"Model"then
local t
if n:IsA"BasePart"then
t=n.Position
elseif n.PrimaryPart then
t=n.PrimaryPart.Position
end
if t then
s.position={x=math.floor(t.X),y=math.floor(t.Y),z=math.floor(t.Z)}
end
end
end)
table.insert(k.nameMatches,{
name=m,
className=n.ClassName,
path=safeGetFullName(n),
matchedPattern=q,
extra=next(s)~=nil and s or nil,
})
end
break
end
end
end

local m={
game:GetService"ReplicatedStorage",
c,
game:GetService"StarterPlayer",
}
local n=b.LocalPlayer
if n then
table.insert(m,n)
local o=n:FindFirstChildOfClass"PlayerGui"
if o then table.insert(m,o)end
end

for o,p in m do
pcall(function()
for q,r in p:GetDescendants()do
checkName(r.Name,r)
end
end)
end

if j then
local o=0
local p={}

pcall(function()
if type(getscripts)=="function"then
for q,r in getscripts()do
if#p>=i*2 then break end
table.insert(p,r)
end
end
end)
pcall(function()
if type(getloadedmodules)=="function"then
for q,r in getloadedmodules()do
if#p>=i*2 then break end
table.insert(p,r)
end
end
end)

for q,r in p do
if o>=i then break end
local s=""
pcall(function()s=r.Name end)
local t=safeGetFullName(r)

local u=safeDecompile(r)
if u then
o+=1
local v={}
for w,x in e do
if string.find(u,x.pattern,1,true)then
if not v[x.category]then
v[x.category]={}
end
table.insert(v[x.category],{
pattern=x.pattern,
severity=x.severity,
})
end
end

if next(v)~=nil then
local w={}
local x="low"
for y,z in v do
table.insert(w,y)
for A,B in z do
if B.severity=="high"then x="high"
elseif B.severity=="medium"and x~="high"then x="medium"
end
end
end

local y
for z,A in e do local
B=string.find(u,A.pattern,1,true)
if B then
local C=B
while C>1 and string.sub(u,C-1,C-1)~="\n"do
C=C-1
end
local D=string.find(u,"\n",B,true)
if not D then D=math.min(B+200,#u)end
y=string.sub(u,C,math.min(D,C+200))
break
end
end

table.insert(k.sourceMatches,{
scriptName=s,
scriptPath=t,
categories=w,
maxSeverity=x,
matchedPatterns=v,
snippet=y,
})
end
end
end
k.summary.scriptsScanned=o
end

local function checkRemotesForReporting()
local o={}
pcall(function()
for p,q in m do
for r,s in q:GetDescendants()do
if s:IsA"RemoteEvent"or s:IsA"RemoteFunction"then
local t=string.lower(s.Name)
for u,v in ipairs{"report","flag","kick","ban","detect","exploit","cheat","log","alert","notify","webhook"}do
if string.find(t,v,1,true)then
table.insert(o,{
name=s.Name,
className=s.ClassName,
path=safeGetFullName(s),
matchedKeyword=v,
})
break
end
end
end
end
end
end)
return o
end
k.remoteReports=checkRemotesForReporting()

local o={high=0,medium=0,low=0}
for p,q in k.sourceMatches do
o[q.maxSeverity]=(o[q.maxSeverity]or 0)+1
end

k.summary.nameMatches=#k.nameMatches
k.summary.sourceMatches=#k.sourceMatches
k.summary.remoteReports=#k.remoteReports
k.summary.highSeverity=o.high
k.summary.mediumSeverity=o.medium
k.summary.lowSeverity=o.low
k.summary.likelyHasAntiCheat=#k.nameMatches>0 or#k.sourceMatches>0

return k
end)















local h=[==[
local genv = (type(getgenv) == "function") and getgenv() or _G

local hasHookMeta = type(hookmetamethod) == "function"
local hasNewCC = type(newcclosure) == "function"
local hasRawMeta = type(getrawmetatable) == "function"
local hasNamecallMethod = type(getnamecallmethod) == "function"
local hasCallingScript = type(getcallingscript) == "function"
local hasConnections = type(getconnections) == "function"
local hasFuncScript = type(getfunctionscript) == "function"

local function wrap(fn)
    if hasNewCC then return newcclosure(fn) end
    return fn
end

-- Resolve a GetFullName() path (e.g. "ReplicatedStorage.AC.Report") to an instance.
local function resolvePath(path)
    local ok, inst = pcall(function()
        local parts = string.split(path, ".")
        local startIdx = 1
        if parts[1] == "game" or parts[1] == "Game" then startIdx = 2 end
        local node = game
        for i = startIdx, #parts do
            if not node then return nil end
            node = node:FindFirstChild(parts[i])
        end
        return node
    end)
    if ok then return inst end
    return nil
end

local REPORT_KEYWORDS = { "report", "flag", "kick", "ban", "detect", "exploit", "cheat", "alert", "webhook", "log", "notify" }
local MOVEMENT_KEYS = { WalkSpeed = true, JumpPower = true, JumpHeight = true }

-- Idempotent install: if already present, just re-arm with the latest config.
local existing = genv.__ACB
if existing and existing.installed then
    existing.config = CONFIG
    existing.enabled = true
    if existing.rebuildSets then existing.rebuildSets() end
    if existing.captureBaseline then existing.captureBaseline() end
    return "[ACB] Already installed; re-armed with latest config (no new hooks added)."
end

local ACB = {
    installed = false,
    enabled = true,
    config = CONFIG,
    originals = {},
    acScripts = {},
    reportRemotes = {},
    baselines = setmetatable({}, { __mode = "k" }),
}
genv.__ACB = ACB

function ACB.rebuildSets()
    table.clear(ACB.acScripts)
    table.clear(ACB.reportRemotes)
    for _, p in ipairs(ACB.config.acScriptPaths or {}) do
        local inst = resolvePath(p)
        if inst then ACB.acScripts[inst] = true end
    end
    for _, p in ipairs(ACB.config.reportRemotePaths or {}) do
        local inst = resolvePath(p)
        if inst then ACB.reportRemotes[inst] = true end
    end
end

function ACB.captureBaseline()
    pcall(function()
        local plr = game:GetService("Players").LocalPlayer
        local char = plr and plr.Character
        local hum = char and char:FindFirstChildOfClass("Humanoid")
        if hum then
            ACB.baselines[hum] = {
                WalkSpeed = hum.WalkSpeed,
                JumpPower = hum.JumpPower,
                JumpHeight = hum.JumpHeight,
            }
        end
    end)
end

ACB.rebuildSets()
ACB.captureBaseline()

pcall(function()
    local plr = game:GetService("Players").LocalPlayer
    if plr then
        plr.CharacterAdded:Connect(function()
            task.wait(0.5)
            ACB.captureBaseline()
        end)
    end
end)

local function nameLooksReport(inst)
    local ok, name = pcall(function() return inst.Name end)
    if not ok or type(name) ~= "string" then return false end
    name = string.lower(name)
    for _, kw in ipairs(REPORT_KEYWORDS) do
        if string.find(name, kw, 1, true) then return true end
    end
    return false
end

local function callerIsAC()
    if not hasCallingScript then return false end
    local ok, cs = pcall(getcallingscript)
    if not ok or not cs then return false end
    if ACB.acScripts[cs] then return true end
    local ok2, n = pcall(function() return cs.Name end)
    if ok2 and type(n) == "string" then
        n = string.lower(n)
        for _, pat in ipairs(ACB.config.acNamePatterns or {}) do
            if string.find(n, pat, 1, true) then return true end
        end
    end
    return false
end

function ACB.disable() ACB.enabled = false end
function ACB.enable() ACB.enabled = true end
genv.__ACB_disable = ACB.disable

if not (hasHookMeta and hasRawMeta) then
    ACB.enabled = false
    return "[ACB] Executor lacks hookmetamethod/getrawmetatable; cannot install metamethod hooks. Nothing applied."
end

-- __namecall: block kicks (on Players) and report/flag remote calls.
if hasNamecallMethod then
    local oldNamecall
    oldNamecall = hookmetamethod(game, "__namecall", wrap(function(self, ...)
        if ACB.enabled then
            local ok, method = pcall(getnamecallmethod)
            if ok and type(method) == "string" then
                if method == "Kick" then
                    local okp, isPlayer = pcall(function()
                        return typeof(self) == "Instance" and self:IsA("Player")
                    end)
                    if okp and isPlayer then return end
                elseif (method == "FireServer" or method == "InvokeServer") and ACB.config.blockReports then
                    if ACB.reportRemotes[self] or nameLooksReport(self) then
                        if method == "InvokeServer" then return nil end
                        return
                    end
                end
            end
        end
        return oldNamecall(self, ...)
    end))
    ACB.originals.namecall = oldNamecall
end

-- __index: spoof movement reads to anti-cheat callers only, to the captured
-- baseline. The player's own scripts keep seeing the real values.
if ACB.config.spoofMovement and hasCallingScript then
    local oldIndex
    oldIndex = hookmetamethod(game, "__index", wrap(function(self, key)
        if ACB.enabled and MOVEMENT_KEYS[key] then
            if callerIsAC() then
                local base = ACB.baselines[self]
                if base and base[key] ~= nil then
                    return base[key]
                end
            end
        end
        return oldIndex(self, key)
    end))
    ACB.originals.index = oldIndex
end

-- Aggressive: disconnect live connections whose function belongs to a detected
-- anti-cheat script. Best-effort and fully gated on executor support.
if ACB.config.mode == "aggressive" and hasConnections and hasFuncScript then
    pcall(function()
        local RunService = game:GetService("RunService")
        local signals = { RunService.Heartbeat, RunService.Stepped }
        pcall(function() table.insert(signals, RunService.RenderStepped) end)
        for _, sig in ipairs(signals) do
            local okc, conns = pcall(getconnections, sig)
            if okc and type(conns) == "table" then
                for _, conn in ipairs(conns) do
                    pcall(function()
                        local fn = conn.Function
                        if fn then
                            local cs = getfunctionscript(fn)
                            if cs and ACB.acScripts[cs] then
                                if conn.Disable then conn:Disable() else conn.Enabled = false end
                            end
                        end
                    end)
                end
            end
        end
    end)
end

ACB.installed = true
return "[ACB] Installed. mode=" .. tostring(ACB.config.mode)
    .. " acScripts=" .. tostring(#(ACB.config.acScriptPaths or {}))
    .. " reportRemotes=" .. tostring(#(ACB.config.reportRemotePaths or {}))
    .. " spoofMovement=" .. tostring(ACB.config.spoofMovement)
    .. " blockReports=" .. tostring(ACB.config.blockReports)
    .. ". Call getgenv().__ACB.disable() to turn it off."
]==]

g:BindToType("anticheat-bypass",function(i)
local j=i.target or"auto"
local k=i.mode=="aggressive"and"aggressive"or"safe"

local l={}
local m=math.max(5,math.min(tonumber(i.maxScripts)or 20,50))

if j=="auto"then
local n=0
local o={}
pcall(function()
if type(getscripts)=="function"then
for p,q in getscripts()do
if#o>=m*2 then break end
table.insert(o,q)
end
end
end)
pcall(function()
if type(getloadedmodules)=="function"then
for p,q in getloadedmodules()do
if#o>=m*2 then break end
table.insert(o,q)
end
end
end)

for p,q in o do
if n>=m then break end
local r=""
pcall(function()r=q.Name end)
local s=safeGetFullName(q)

local t=string.lower(r)
local u=false
for v,w in d do
if string.find(t,w,1,true)then
u=true
break
end
end

local v=safeDecompile(q)
if v then
n+=1
if not u then
for w,x in e do
if x.severity=="high"and string.find(v,x.pattern,1,true)then
u=true
break
end
end
end
if u then
local w={}
for x,y in e do
if string.find(v,y.pattern,1,true)then
w[y.category]=true
end
end
table.insert(l,{
name=r,
path=s,
checks=w,
})
end
end
end
end


local n={}
do
local o={}
local p={
game:GetService"ReplicatedStorage",
c,
}
local q=b.LocalPlayer
if q then
table.insert(p,q)
local r=q:FindFirstChildOfClass"PlayerGui"
if r then table.insert(p,r)end
end
for r,s in p do
pcall(function()
for t,u in s:GetDescendants()do
if u:IsA"RemoteEvent"or u:IsA"RemoteFunction"then
local v=string.lower(u.Name)
for w,x in ipairs{"report","flag","kick","ban","detect","exploit","cheat","log","alert","notify","webhook"}do
if string.find(v,x,1,true)then
local y=safeGetFullName(u)
if not o[y]then
o[y]=true
table.insert(n,y)
end
break
end
end
end
end
end)
end
end


local o=false
local p=(#l==0)or(#n>0)
local q={}
for r,s in l do
table.insert(q,s.path)
if s.checks.speed_check or s.checks.position_check or s.checks.movement_check
or s.checks.velocity_check or s.checks.jump_check then
o=true
end
if s.checks.remote_report or s.checks.kick or s.checks.ban then
p=true
end
end


local r={
hookmetamethod=type(hookmetamethod)=="function",
hookfunction=type(hookfunction)=="function",
newcclosure=type(newcclosure)=="function",
getrawmetatable=type(getrawmetatable)=="function",
getnamecallmethod=type(getnamecallmethod)=="function",
getcallingscript=type(getcallingscript)=="function",
getconnections=type(getconnections)=="function",
getfunctionscript=type(getfunctionscript)=="function",
}


local function qstr(s)
s=string.gsub(tostring(s),"\\","\\\\")
s=string.gsub(s,'"','\\"')
s=string.gsub(s,"\n","\\n")
s=string.gsub(s,"\r","")
return'"'..s..'"'
end
local function arr(s)
local t={}
for u,v in ipairs(s)do
table.insert(t,qstr(v))
end
return"{ "..table.concat(t,", ").." }"
end

local s={}
for t,u in d do
table.insert(s,u)
end

local t="{\n"
.."  mode = "..qstr(k)..",\n"
.."  spoofMovement = "..tostring(o)..",\n"
.."  blockReports = "..tostring(p)..",\n"
.."  acScriptPaths = "..arr(q)..",\n"
.."  acNamePatterns = "..arr(s)..",\n"
.."  reportRemotePaths = "..arr(n)..',\n}'


local u="-- Anti-Cheat Bypass (client-side). Review before executing.\n"
.."-- Detected AC scripts: "..tostring(#q)
.." | report remotes: "..tostring(#n)
.." | mode: "..k.."\n"
.."local CONFIG = "..t.."\n"
..h

local v={
"Client hooks cannot defeat server-side validation; if the server recomputes speed/position or validates remotes, these hooks will not help.",
"Movement spoofing only runs when getcallingscript is available, and only lies to anti-cheat callers using the baseline captured at install - crank values AFTER running this so the baseline stays legit.",
"Report-remote blocking matches detected remotes by reference plus a name-keyword fallback; obfuscated/renamed report remotes may be missed - confirm with remote-spy.",
"Re-running this re-arms the same install instead of stacking hooks. Turn it off in-game with getgenv().__ACB.disable().",
}
if not r.hookmetamethod or not r.getrawmetatable then
table.insert(v,"WARNING: this executor lacks hookmetamethod/getrawmetatable; the script will no-op. A different executor is required.")
end
if o and not r.getcallingscript then
table.insert(v,"WARNING: movement checks were detected but getcallingscript is unavailable, so movement spoofing is disabled to avoid breaking the player's own reads.")
end
if k=="aggressive"and(not r.getconnections or not r.getfunctionscript)then
table.insert(v,"NOTE: aggressive disconnect needs getconnections + getfunctionscript; unavailable here, so aggressive falls back to the hook-based bypass only.")
end

return{
bypassCode=u,
detectedCount=#l,
detectedComponents=(function()
local w={}
for x,y in l do
local z={}
for A,B in y.checks do
table.insert(z,A)
end
table.insert(w,{name=y.name,path=y.path,checks=z})
end
return w
end)(),
reportRemotes=n,
executorCapabilities=r,
mode=k,
applied={
spoofMovement=o and r.getcallingscript or false,
blockReports=p,
aggressiveDisconnect=k=="aggressive"and r.getconnections and r.getfunctionscript or false,
},
notes=v,
warning="Review the bypass code before executing. Server-side anti-cheat cannot be bypassed from the client.",
}
end)

end end function a.v():typeof(__modImpl())local b=a.cache.v if not b then b={c=__modImpl()}a.cache.v=b end return b.c end end do local function __modImpl()

return function(b,c)
local d=b.AntiAFK

c:BindToType("anti-afk",function(e)
if type(d)~="table"then
return{
action=e.action or"status",
active=false,
error="Anti-AFK controller is unavailable on this connector.",
}
end

local f=e.action or"status"

if f=="enable"then

getgenv().MCP_DisableAntiAFK=nil
local g=d.Ensure()
return{
action="enable",
active=g,
message=g
and"Anti-AFK enabled: Player.Idled handler connected and ready."
or"Anti-AFK could not be enabled (no LocalPlayer available).",
}
elseif f=="disable"then
d.Disable()
getgenv().MCP_DisableAntiAFK=true
return{
action="disable",
active=false,
message="Anti-AFK disabled: Player.Idled handler disconnected.",
}
end

local g=d.Status()
g.action="status"
g.message=g.active
and"Anti-AFK is active: the Player.Idled handler is connected."
or"Anti-AFK is inactive: the Player.Idled handler is not connected."
return g
end)
end end function a.w():typeof(__modImpl())local b=a.cache.w if not b then b={c=__modImpl()}a.cache.w=b end return b.c end end do local function __modImpl()

return function(b)
local c=b.CreateBridge
local d=b.WaitForBridgeClientId
local e=b.ScriptMappingPipeline
local f=b.StartUploadQueue
local g=b.PublishScriptMappingStatus
local h=b.ResetScriptMappingState
local i=b.StartScriptMapping
local j=b.StartFailedScriptResync
local k=b.ResumeDeferredScriptMappings
local l=1
local m=30
while true do
local n,o=pcall(c)

if not n then
task.wait(l)
l=math.min(l*1.5,m)
continue
end

l=1

local p=d(o)
if p then
e.bridge=o
f()

if e.clientId~=p then
h(p)
end

if not getgenv().DisableInitialScriptDecompMapping then
i(p)
j()
k()
g()
else
e.clientId=p
e.disabled=true
e.stateVersion+=1
g()
end
end

local q={a.n()
,a.o()
,a.p()
,a.q()
,a.r()
,a.s()
,a.t()
,a.u()
,a.v()
,a.w()
,
}
for r,s in q do
s(b,o)
end

getgenv().MCP_ActiveBridge=o
o:WaitForDisconnect()
getgenv().MCP_ActiveBridge=nil

if e.bridge==o then
e.bridge=nil
end
task.wait(l)
l=math.min(l*1.5,m)
end
end end function a.x():typeof(__modImpl())local b=a.cache.x if not b then b={c=__modImpl()}a.cache.x=b end return b.c end end end

if getgenv().MCP_Loaded==true then
local b=getgenv().MCP_ActiveBridge
if b~=nil and b.Connected==true then
return
end
end

getgenv().MCP_Loaded=true

local b=getgenv().BridgeURL or getgenv().bridgeurl or...or"localhost:16384"
getgenv().BridgeURL=b
getgenv().bridgeurl=b

if not game:IsLoaded()then
game.Loaded:Wait()
end

local c=a.a()

if getgenv().MCP_DisableAntiAFK~=true then
c.Ensure()
end

local d=cloneref or function(d)return d end

local e:RobloxReplicatedStorage=d(game:GetService"RobloxReplicatedStorage")
local f:VirtualInputManager=d(Instance.new"VirtualInputManager")
local g:MarketplaceService=d(game:GetService"MarketplaceService")
local h:CoreGui=d(game:GetService"CoreGui")
local i:CorePackages=d(game:GetService"CorePackages")
local j:ScriptContext=d(game:GetService"ScriptContext")
local k:HttpService=d(game:GetService"HttpService")
local l:LogService=d(game:GetService"LogService")
local m:Players=d(game:GetService"Players")

local n
do



local o='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

n=base64encode or function(p)
return((p:gsub('.',function(q)
local r,s='',q:byte()
for t=8,1,-1 do r=r..(s%2^t-s%2^(t-1)>0 and'1'or'0')end
return r
end)..'0000'):gsub('%d%d%d?%d?%d?%d?',function(q)
if(#q<6)then return''end
local r=0
for s=1,6 do r=r+(q:sub(s,s)=='1'and 2^(6-s)or 0)end
return o:sub(r+1,r+1)
end)..({'','==','='})[#p%3+1])
end
end


local o=type(getscripthash)=="function"and getscripthash or nil
local p=type(decompile)=="function"and decompile or nil

local q=loadstring(game:HttpGet"https://raw.githubusercontent.com/chadhyatt/LuaEncode/refs/heads/master/src/LuaEncode.lua")()

local r=8
local s=60
local t=500

local function SanitizeForOutput(u,v,w)
v=v or 0
local x=typeof(u)

if x=="Instance"then
local y,z=pcall(function()return u:GetFullName()end)
return y and z or tostring(u)
elseif x=="string"then
if#u>t then
return string.sub(u,1,t)
.."â¦(+"..(#u-t).." chars omitted)"
end
return u
elseif x=="number"or x=="boolean"or x=="nil"then
return u
elseif x~="table"then
return tostring(u)
end

if v>=r then
return"<table: max depth reached>"
end

w=w or{}
if w[u]then
return"<cyclic table>"
end
w[u]=true

local y={}
local z=0
local A=0
for B,C in pairs(u)do
if z>=s then
A+=1
continue
end
z+=1
local D=B
if typeof(B)~="string"and typeof(B)~="number"then
D=tostring(B)
end
y[D]=SanitizeForOutput(C,v+1,w)
end
if A>0 then
y.__omitted=A.." more entries omitted"
end

w[u]=nil
return y
end

local function StripDecompilerBanner(u)
if typeof(u)~="string"then return u end
return(string.gsub(u,"^%s*%-%-[^\n]*[Dd]ecompiled[^\n]*\n","",1))
end

local u=getnilinstances or function()return{}end

local v=(
typeof(WebSocket)~="nil"and
typeof(WebSocket.connect)=="function"
)and(getgenv().DisableWebSocket~=true)

local function GenerateSessionGuid()
local w,x=pcall(function()
return k:GenerateGUID(false)
end)
if w and type(x)=="string"and x~=""then
return x
end
return tostring(os.clock()).."-"..tostring(math.random(1,1000000000))
end

local function GetClientIdentityKey()
local w=m.LocalPlayer
return table.concat({
tostring(game.PlaceId or 0),
tostring(game.JobId or""),
tostring(w and w.UserId or 0),
},":")
end

local function GetStableClientSessionId()
local w=GetClientIdentityKey()
if type(getgenv().MCP_ClientSessionId)~="string"or getgenv().MCP_ClientIdentityKey~=w then
getgenv().MCP_ClientSessionId=GenerateSessionGuid()
getgenv().MCP_ClientIdentityKey=w
end
return getgenv().MCP_ClientSessionId
end

local function GetRegistrationInfo()
local w=m.LocalPlayer
local x="Unknown"
pcall(function()
local y=g:GetProductInfo(game.PlaceId)
x=y.Name
end)
return{
type="register",
username=w and w.Name or"Unknown",
userId=w and w.UserId or 0,
placeId=game.PlaceId,
jobId=game.JobId,
placeName=x,
sessionId=GetStableClientSessionId(),
}
end

local w=a.b(){
HttpService=k,
BridgeURL=b,
WebSocketAvailable=v,
GetRegistrationInfo=GetRegistrationInfo,
SanitizeForOutput=SanitizeForOutput,
LuaEncode=q,
}
local x=w.CreateBridge

local y=a.c()
local z=a.d()
local A=a.e()
local B=a.f()
local C=a.g()
local D=z.new()
local E=math.max(
1,
math.min(math.floor(tonumber(getgenv().MCP_ScriptMappingWorkers)or 24),64)
)
local F=a.h().new(
D,
E
)
local G=math.max(
5,
math.min(tonumber(getgenv().MCP_FailedScriptResyncInterval)or 30,600)
)
local H=a.i().new(D,{
IntervalSeconds=G,
MaxDelaySeconds=math.max(G,300),
BatchSize=math.max(
1,
math.min(math.floor(tonumber(getgenv().MCP_FailedScriptResyncBatchSize)or 8),32)
),
})
local I=a.j().new(
D,
H
)
local J=a.k(){
ScriptMappingPipeline=D,
HttpService=k,
BridgeURL=b,
JobStatus=I,
}
local K=a.l(){
ScriptMappingPipeline=D,
HttpService=k,
BridgeURL=b,
StripDecompilerBanner=StripDecompilerBanner,
base64_encode=n,
BuiltInDecompile=p,
GetScriptHash=o,
DecompilerAttemptState=B,
PreparedScript=C,
Concurrency=F,
}
local L=a.m(){
ScriptMappingPipeline=D,
WorkerPool=y,
UploadSession=A,
GenerateSessionGuid=GenerateSessionGuid,
CoreGui=h,
CorePackages=i,
ScriptContext=j,
getnilinstances=u,
WorkerCount=E,
Concurrency=F,
JobStatus=I,
FailedResync=H,
UploadClient=J,
DecompilerClient=K,
}
local M=J.StartUploadQueue
local function PublishScriptMappingStatus()
I:Publish()
end
local N=L.StartScriptMapping
local O=L.StartFailedScriptResync
local P=L.ResetScriptMappingState
local Q=L.ResumeDeferredScriptMappings
local R=L.GetScriptByDebugId
local S=L.QueueMappedScriptSource
local T=L.DecompileScriptSource

local function WaitForBridgeClientId(U)
local V=os.clock()+5
repeat
if U.ClientId then
return U.ClientId
end
if not U.Connected then
return nil
end
task.wait(0.05)
until os.clock()>V

return nil
end a.x()

{
CreateBridge=x,
WaitForBridgeClientId=WaitForBridgeClientId,
ScriptMappingPipeline=D,
StartUploadQueue=M,
PublishScriptMappingStatus=PublishScriptMappingStatus,
ResetScriptMappingState=P,
StartScriptMapping=N,
StartFailedScriptResync=O,
ResumeDeferredScriptMappings=Q,
GetScriptByDebugId=R,
DecompileScriptSource=T,
QueueMappedScriptSource=S,
LogService=l,
MarketplaceService=g,
RobloxReplicatedStorage=e,
VirtualInputManager=f,
LuaEncode=q,
HttpService=k,
base64_encode=n,
AntiAFK=c,
}