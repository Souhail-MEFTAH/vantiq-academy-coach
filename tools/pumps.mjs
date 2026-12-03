#!/usr/bin/env node
/**
 * The pump monitoring labs' known-good states: builds the application stage by stage and records every definition.
 *
 *   node tools/pumps.mjs build [--to <stage>]   rebuild all stages (or up to one) and write tools/pumps-stages.json
 *   node tools/pumps.mjs build --from <stage>   on top of what is there, from this stage on; for trying things out, writes no file
 *   node tools/pumps.mjs replay [--to <stage>]  prove pumps-stages.json: build the application from that file alone
 *   node tools/pumps.mjs test [--seconds n] [--all]  send live readings through the MQTT broker and watch every task
 *   node tools/pumps.mjs solutions              write the labs' content/labs/foundations-‹lab›/solution.json from the recorded stages
 *   node tools/pumps.mjs clean                  delete what this tool created
 *
 * Needs VANTIQ_INSTALL_TOKEN (env or tools/.env) for the test namespace and works only there, in package
 * com.vantiq.pumps and project PumpMonitorProject. `build` and `replay` start with `clean` and leave both MQTT sources
 * inactive.
 *
 * The stages follow Vantiq's foundation labs (sources to dashboard), with everything in one package.
 *
 * pumps-stages.json, one entry per stage, holds what differs from the stage before it:
 *   changed    complete definitions as the server returned them (procedures: `script` is the VAIL source to write). The
 *              project is in the first stage only; applySolution lists everything else in it.
 *   removed    resources that are gone
 *   records    rows to insert
 *   resave     services to save once more after their handlers, so that the server generates their state
 *   generated  resources the server makes by itself (state types and procedures; rules are not listed). Never write them.
 *              A service's definition still mentions them (globalType, partitionedType, interface entries with isGenerated,
 *              scheduledProcedures): leave those out when writing to a fresh namespace, as authored() does.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import * as v from './vantiq.mjs';

const SERVER = 'https://dev.vantiq.com';
const NAMESPACE = 'sm_Academy_Install';
const PKG = 'com.vantiq.pumps';
const PROJECT = 'PumpMonitorProject';
const IN_PACKAGE = { $regex: `^${PKG.replaceAll('.', '\\.')}\\.` };
/** Stands for the learner's user id in the topics; the learner's own sources hold their user id. */
const GOLDEN_USER = 'coach-golden-7f3a';
const OUT = path.join(v.REPO_ROOT, 'tools', 'pumps-stages.json');
const KINDS = ['clients', 'designmodels', 'collaborationtypes', 'services', 'sources', 'types', 'procedures', 'rules', 'documents'];
const RECORDED = ['projects', 'sources', 'types', 'services', 'collaborationtypes', 'procedures', 'designmodels', 'clients'];
const [cmd, ...args] = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

const SENSE = `${PKG}.SenseService`;
const ANALYZE = `${PKG}.AnalyzeService`;
const GEO = `${PKG}.GeoService`;
const REPAIR = `${PKG}.RepairService`;
const INGEST = `${SENSE}.IngestSensorEventsVEH`;
const HANDLER = `${ANALYZE}.PumpEvent`;
const MODEL = `${PKG}.PumpMonitorDM`;
const CLIENT = `${PKG}.AnalyzeReportClient`;
const FAILED = `${REPAIR}.PumpFailure`;
const REQUEST = `${PKG}.PumpRepairRequestClient`;
const DETAILS = `${PKG}.PumpRepairDetailsClient`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** The same id for the same thing on every build, so that rebuilding changes nothing. */
const uuid = (name) => {
  const h = crypto.createHash('sha1').update(`${PKG}/${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const stable = (x) => JSON.stringify(x, (_k, o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : o));

// ---------- definitions ----------

const props = (types) => Object.fromEntries(Object.entries(types).map(([n, type]) => [n, { type, required: false, multi: false, unique: false, encrypted: false }]));
const schema = (name, types) => ({ name: `${PKG}.${name}`, role: 'schema', properties: props(types) });

const mqtt = (name, reading, messageType = null) => ({
  name: `${PKG}.${name}`,
  type: 'MQTT',
  active: true,
  activationConstraint: '',
  messageType,
  autoUnwind: false,
  mockProcedures: {},
  config: {
    passwordType: 'string',
    contentType: 'application/json',
    qos: 'AT_LEAST_ONCE',
    keepAliveInterval: 15,
    connectionTimeout: 15,
    cleanSession: true,
    maxInflight: 10,
    serverURIs: ['tcp://public.vantiq.com:1883'],
    topics: [`/pump/training/${GOLDEN_USER}/${reading}`],
  },
});

const service = (name, more = {}) => ({
  name,
  active: true,
  description: null,
  eventTypes: {},
  interface: [],
  internalEventHandlers: [],
  isAgent: false,
  replicationFactor: 1,
  scheduledProcedures: {},
  ...more,
});

/** Outbound event: a direction and its schema, delivered at most once. */
const outbound = (type) => ({ direction: 'OUTBOUND', eventSchema: `${PKG}.${type}`, isReliable: false });
const param = (name, type) => ({ name, type, multi: false, required: false, default: null, description: null });

const ex = (expression) => ({ type: 'expression', expression });
const exprs = (o) => Object.fromEntries(Object.entries(o).map(([k, e]) => [k, ex(e)]));

/** Pattern versions and settings as this server's IDE (1.44) creates them when a task is dragged on the canvas. */
const PATTERNS = {
  EventStream: [5, { inboundResource: null, inboundResourceId: null, eventTypeName: null, schema: null, op: null, condition: null }],
  Enrich: [5, { associatedType: null, foreignKeys: null }],
  Join: [5, { joinOrder: null, order: null, withinDuration: null, constraints: null, imports: null }],
  Transformation: [5, { transformation: null, transformInPlace: null, schema: null, imports: null }],
  PublishToService: [3, { service: null, eventTypeName: null, processedByClause: null }],
  SplitByGroup: [5, { groupBy: null, imports: null }],
  Dwell: [6, { condition: null, duration: null, imports: null }],
  CachedEnrich: [5, { associatedType: null, foreignKeys: null, refreshInterval: null }],
  Procedure: [5, { procedure: null, imports: null, parameters: null, partitionKey: null, returnBehavior: null, returnProperty: null, schema: null, redeliverOnError: null }],
  Analytics: [5, { inboundProperties: null, reservoirType: null, windowLength: null, operations: null, dimension: null }],
  SaveToType: [3, { type: null, upsert: null }],
  Assign: [10, { roleType: null, roleName: null, entityId: null, assignedValue: null, imports: null }],
  Recommend: [5, { candidateType: null, imports: null, recommendationProcedure: null, matchDirectives: null, matchType: null, returnBehavior: null, returnProperty: null }],
  LoopWhile: [3, { condition: null, imports: null, maxRetryCount: null, counterProperty: null }],
  Notify: [8, { pushSourceName: null, title: null, body: null, clientName: null, users: null, imports: null, maxResponseTime: null, firstResponseFilter: null, disableTemplateSubstitution: null }],
  GetCollaboration: [5, { taskName: null, returnBehavior: null, returnProperty: null }],
  CloseCollaboration: [2, { status: null }],
  AccumulateState: [5, { procedure: null, outboundBehavior: null, outboundProperty: null, stateProperty: null, resetFrequency: null, schema: null, imports: null }],
};

/** A handler from [task, pattern, parents, settings, x, y]. A parent is a task, or "task:event" for an event that is not its default one. */
function handler(name, tasks) {
  const assembly = {};
  const coordinates = {};
  for (const [task, pattern, parents, configuration, x, y] of tasks) {
    const [patternVersion, defaults] = PATTERNS[pattern];
    const id = uuid(`${name}/${task}`);
    const streams = { childStreams: [] };
    for (const t of tasks)
      for (const parent of t[2]) {
        const [from, event] = parent.split(':');
        if (from === task) (streams[event ? `${event}Streams` : 'childStreams'] ||= []).push(t[0]);
      }
    assembly[task] = { name: task, pattern, patternVersion, uuid: id, downstreamReferences: {}, configuration: { ...defaults, ...configuration, parentStreams: parents, ...streams } };
    coordinates[id] = { x, y };
  }
  return {
    name,
    active: true,
    isEventHandler: true,
    isComponent: false,
    disableBadging: false,
    keyTypes: ['system.collaborations'],
    assembly,
    contextualizedAssembly: {},
    ars_properties: { dataVersion: 5, isHidden: false, graph: { coordinates } }, // no zoom stored: the IDE fits it to the pane
  };
}

const fromSource = (source, type) => ({ inboundResource: 'sources', inboundResourceId: `${PKG}.${source}`, schema: `${PKG}.${type}` });
const publish = (svc, eventTypeName) => ({ service: svc, eventTypeName });

/** The tasks of IngestSensorEventsVEH, up to a stage. */
const INGEST_TASKS = {
  'f21-service': [
    ['TempSensor', 'EventStream', [], fromSource('TempSensorSource', 'TempReading'), 0, 0],
    ['RPMSSensor', 'EventStream', [], fromSource('RPMSSensorSource', 'RPMSReading'), 200, 0],
  ],
  'f32-enrich': [
    ['EnrichTemp', 'Enrich', ['TempSensor'], { associatedType: `${PKG}.Sensors`, foreignKeys: exprs({ SensorId: 'event.SensorId' }) }, 0, 80],
    ['EnrichRPMS', 'Enrich', ['RPMSSensor'], { associatedType: `${PKG}.Sensors`, foreignKeys: exprs({ SensorId: 'event.SensorId' }) }, 200, 80],
  ],
  'f32-join': [
    ['JoinStreams', 'Join', ['EnrichTemp', 'EnrichRPMS'], { constraints: [{ type: 'VAIL Expression', value: 'EnrichTemp.Sensors.PumpId == EnrichRPMS.Sensors.PumpId' }], withinDuration: '11 seconds' }, 100, 160],
    [
      'TransformEvents',
      'Transformation',
      ['JoinStreams'],
      { transformation: exprs({ PumpId: 'event.EnrichTemp.Sensors.PumpId', RPMS: 'event.EnrichRPMS.RPMS', Temp: 'event.EnrichTemp.Temp', Time: 'now()' }), transformInPlace: false },
      100,
      240,
    ],
  ],
  'f33-publish': [['PublishPumpEvent', 'PublishToService', ['TransformEvents'], publish(SENSE, 'PumpEvent'), 100, 320]],
};

const READING = { PumpId: 'event.PumpId', RPMS: 'event.RPMS', Temp: 'event.Temp', Time: 'event.Time' };
const OPERATIONS = { Count: true, Mean: true, Median: true, Max: true, Min: true, StandardDeviation: true, GeometricMean: false, Variance: false, Skewness: false, Kurtosis: false };

/** The tasks of the PumpEvent handler, up to a stage. The stream is EventStream until the learner renames it. */
const pumpStream = (name) => [name, 'EventStream', [], { inboundResource: 'services', inboundResourceId: ANALYZE, eventTypeName: 'PumpEvent' }, 0, 0];
const PUMP_TASKS = {
  'f42-detect': [
    pumpStream('PumpStatusStream'),
    ['SplitByPump', 'SplitByGroup', ['PumpStatusStream'], { groupBy: 'event.PumpId' }, 250, 80],
    [
      'PumpStatusCheck',
      'Dwell',
      ['SplitByPump'],
      { condition: [{ prop: 'RPMS', op: '>', expression: '4250' }, { prop: 'Temp', op: '>', expression: '199' }], duration: { type: 'IntervalString', value: '5 seconds' } },
      0,
      160,
    ],
  ],
  'f42-address': [
    ['AddDetails', 'CachedEnrich', ['PumpStatusCheck'], { associatedType: `${PKG}.PumpDetails`, foreignKeys: exprs({ PumpId: 'event.PumpId' }), refreshInterval: '1 hour' }, 0, 240],
    ['AddressLookup', 'Procedure', ['AddDetails'], { procedure: `${GEO}.lookupAddress`, returnBehavior: 'Use Return Value as Outbound event' }, 0, 320],
    [
      'Transform',
      'Transformation',
      ['AddressLookup'],
      {
        transformation: exprs({ ...READING, Address: 'event.Address', IndoorLocation: 'event.PumpDetails.IndoorLocation', OutdoorLocation: 'event.PumpDetails.OutdoorLocation' }),
        transformInPlace: false,
      },
      0,
      400,
    ],
  ],
  'f42-failure': [['PublishFailure', 'PublishToService', ['Transform'], publish(ANALYZE, 'PumpFailure'), 0, 480]],
  'f51-statistics': [
    [
      'AnalyzeReadings',
      'Analytics',
      ['SplitByPump'],
      { inboundProperties: [{ type: 'Property', value: 'RPMS' }, { type: 'Property', value: 'Temp' }], reservoirType: 'Sliding Time Window', windowLength: '1 hour', operations: OPERATIONS },
      250,
      160,
    ],
    [
      'CollectPumpInfo',
      'Transformation',
      ['AnalyzeReadings'],
      { transformation: exprs({ ...READING, Statistics: `${ANALYZE}.AnalyzeReadingsStateGet_PumpEvent(event.PumpId)` }), transformInPlace: false },
      250,
      240,
    ],
    [
      'LevelProperties',
      'Transformation',
      ['CollectPumpInfo'],
      {
        transformation: exprs({
          ...READING,
          RPMSMean: 'event.Statistics.RPMS.mean',
          RPMSStdDeviation: 'event.Statistics.RPMS.stdDev',
          TempMean: 'event.Statistics.Temp.mean',
          TempStdDeviation: 'event.Statistics.Temp.stdDev',
        }),
        transformInPlace: false,
      },
      250,
      320,
    ],
  ],
  'f51-state': [
    ['Accumulator', 'AccumulateState', ['LevelProperties'], {}, 250, 400],
    ['PublishToPumpStats', 'PublishToService', ['Accumulator'], publish(ANALYZE, 'PumpStats'), 250, 480],
  ],
  'f51-fleet': [
    ['StateArray', 'Procedure', ['PumpStatusStream'], { procedure: `${ANALYZE}.makePumpArray`, returnBehavior: 'Use Return Value as Outbound event' }, 480, 80],
    ['HoldState', 'AccumulateState', ['StateArray'], {}, 480, 160],
  ],
};
/** The tasks of RepairService's PumpFailure handler, up to a stage. */
const REPAIR_TASKS = {
  'f72-types': [
    ['PumpFailureStream', 'EventStream', [], { inboundResource: 'services', inboundResourceId: REPAIR, eventTypeName: 'PumpFailure' }, 200, 0],
    ['SaveToPumpFailureInstance', 'SaveToType', ['PumpFailureStream'], { type: `${PKG}.PumpFailureInstance`, upsert: true }, 0, 80],
  ],
  'f72-technicians': [
    ['AssignPump', 'Assign', ['PumpFailureStream'], { roleType: 'entity', roleName: 'Pump', entityId: 'event.PumpId' }, 200, 80],
    ['SetTarget', 'Transformation', ['AssignPump'], { transformation: exprs({ PumpId: 'event.PumpId', RPMS: 'event.RPMS', Temp: 'event.Temp', Time: 'event.Time', Address: 'event.Address', Location: 'event.OutdoorLocation' }), transformInPlace: false }, 200, 160],
    [
      'FindTechnicians',
      'Recommend',
      ['SetTarget'],
      { candidateType: `${PKG}.Technicians`, recommendationProcedure: 'system.Recommend.nearbyRecommendations', matchDirectives: { excludeProperties: [], maxDistance: 20040000, maxRecommendations: 10 }, returnBehavior: 'Attach Return Value to returnProperty', returnProperty: 'techs' },
      200,
      240,
    ],
  ],
  'f72-notify': [
    ['WhileTechs', 'LoopWhile', ['FindTechnicians'], { condition: 'counter < length(event.techs)', counterProperty: 'counter' }, 200, 320],
    [
      'BroadcastRepairRequest',
      'Notify',
      ['WhileTechs:whileTrue'],
      { title: '"Pump Repair Request"', body: '"Hello " + event.techs[event.counter].Name + ", " + event.PumpId + " is failing"', users: '[event.techs[event.counter].UserId]', clientName: REQUEST },
      200,
      480,
    ],
    ['AssignTech', 'Assign', ['BroadcastRepairRequest:firstResponse'], { roleType: 'collaborator', roleName: 'tech' }, 200, 640],
  ],
  'f72-close': [
    ['GetDetails', 'GetCollaboration', ['AssignTech'], {}, 200, 720],
    ['SendPumpDetails', 'Notify', ['GetDetails'], { title: 'event.entities.Pump.PumpId + " Details"', body: '"Pump Details"', users: '[event.collaborators.tech.username]', clientName: DETAILS }, 200, 800],
    ['EndCollaboration', 'CloseCollaboration', ['SendPumpDetails:response'], { status: 'completed' }, 200, 960],
  ],
};
const upTo = (tasks, stage) => Object.entries(tasks).slice(0, Object.keys(tasks).indexOf(stage) + 1).flatMap(([, t]) => t);

const REVERSE_GEOCODE = `// Looks up the street address of a point with OpenStreetMap's Nominatim service.
PACKAGE ${PKG}
import source ${PKG}.OpenStreetMapSource
PROCEDURE GeoService.OpenStreetMapsReverseGeoCode(location GeoJSON): String

// GeoJSON holds longitude first, then latitude.
var query = {format: "geojson", lon: location.coordinates[0], lat: location.coordinates[1]}
var answer = SELECT FROM SOURCE OpenStreetMapSource WITH path = "/reverse", query = query

// A point in the middle of an ocean has no address: the answer then holds no features.
var address = null
if (answer[0].features != null) {
    address = answer[0].features[0].properties.display_name
}
return address
`;

const LOOKUP_ADDRESS = `// Adds the street address of a pump's outdoor location to an event that already holds the pump's details.
PACKAGE ${PKG}
PROCEDURE GeoService.lookupAddress(evt Object): Object

var found = GeoService.OpenStreetMapsReverseGeoCode(evt.PumpDetails.OutdoorLocation)
evt.Address = found == null ? "Unknown Address" : found
return evt
`;

const MAKE_PUMP_ARRAY = `// The latest reading with statistics of every pump, as one array for the dashboard's table.
PACKAGE ${PKG}
import type ${PKG}.PumpDetails
STATELESS PROCEDURE AnalyzeService.makePumpArray(): Object ARRAY

var fleet = []
for (pump in SELECT PumpId FROM PumpDetails ORDER BY PumpId) {
    // Every pump has its own partition of the Accumulator task's state. It is empty until the pump's first reading.
    var latest = AnalyzeService.AccumulatorStateGet_PumpEvent(pump.PumpId)
    if (latest != null) {
        fleet = fleet + [latest]
    }
}
return fleet
`;

const GET_PUMP_FAILURE = `// The stored failure of one pump, for the technician's client.
PACKAGE ${PKG}
import type ${PKG}.PumpFailureInstance
STATELESS PROCEDURE RepairService.getPumpFailure(pumpId String REQUIRED): Object

var failure = SELECT ONE FROM PumpFailureInstance WHERE PumpId == pumpId
return failure
`;

/** Stands in for the mobile app: an answer to a notification is an event on the topic of the task that sent it. */
const ANSWER_AS_ME = `// Answers the open repair requests as the user who runs it, like a tap on the button in the mobile app.
PACKAGE ${PKG}
PROCEDURE answerAsMe(): String

var said = "Nobody is waiting for an answer."
for (open in RepairService.ActiveCollabsGetActive()) {
    if (open.entities.Pump != null) {
        // Without a technician it is the request that waits, afterwards the details.
        var task = "BroadcastRepairRequest"
        if (open.collaborators.tech != null) {
            task = "SendPumpDetails"
        }
        var topic = "/${FAILED}/tasks/" + task + "/response/trigger"
        var answer = {username: Context.username(), values: {}, submitValue: 100, state: {collaborationId: open.id, rootEventId: open.id}}
        PUBLISH answer TO TOPIC @topic
        said = "Answered " + task + " for " + open.entities.Pump.PumpId
    }
}
return said
`;

/** On Start of the details page: the pump comes from the collaboration, its record from the service. */
const SHOW_FAILURE = `// Without a collaboration (Run in the IDE) there is no pump to show.
let context = client.getCollaborationContext();
if (context) {
    let pump = context.Pump;
    client.data.CurrentPump = pump;
    client.getWidget("PumpString").text = "Pump: " + pump.PumpId;
    client.execute({ pumpId: pump.PumpId }, "${REPAIR}.getPumpFailure",
        function (failure) {
            if (failure) client.sendClientEvent("Pump", failure);
            // The map is there once Google's code has loaded, which can take a moment.
            let map = client.getWidget("PumpLocationMap").map;
            if (map) map.setZoom(14);
        },
        function (errors) {
            client.showHttpErrors(errors, "Reading the failure of " + pump.PumpId);
        });
}`;

const point = (lon, lat) => ({ type: 'Point', coordinates: [lon, lat] });
const SENSORS = [1, 2, 3, 4, 5].flatMap((n) => [{ PumpId: `Pump${n}`, SensorId: `tempSensor${n}` }, { PumpId: `Pump${n}`, SensorId: `rpmsSensor${n}` }]);
const PUMPS = [
  ['Pump1', point(10, 20), point(-119.572033, 37.737636)],
  ['Pump2', point(5, 25), point(-122.06599, 37.90693)],
  ['Pump3', point(10, 15), point(-122.06599, 37.90693)],
  ['Pump4', point(15, 15), point(-122.06599, 37.90693)],
  ['Pump5', point(40, 50), point(-122.065269, 37.904087)],
].map(([PumpId, IndoorLocation, OutdoorLocation]) => ({ PumpId, IndoorLocation, OutdoorLocation }));

// ---------- design model ----------

/** Node and connector types of the Design Model editor. */
const DM = { SERVICE: 51, CLIENT: 52, EXTERNAL: 56, IN: 1, OUT: 2, NEWIN: 3, NEWOUT: 4, NEWEXTOUT: 8, STREAM: 10, NEWSTREAM: 11, FROMEXT: 12, NEWEXTIN: 13, EXTIN: 14, EXTOUT: 15 };

/** The Design Model, with the client once it exists. `outs` are AnalyzeService's outbound events. */
function designModel({ client = false, repair = false, outs = [] } = {}) {
  const id = { sources: uuid('dm/Sources'), sense: uuid('dm/SenseService'), analyze: uuid('dm/AnalyzeService'), client: uuid('dm/AnalyzeReportClient'), repair: uuid('dm/RepairService') };
  const node = (type, key, label, resourceName, x, y, w, h) => ({ uuid: id[key], label, type, x, y, h, w, resourceName, ...(resourceName ? { resourceType: type === DM.CLIENT ? 'system.clients' : 'services' } : {}) });
  const connector = (parent, key, name, type) => ({ parent: id[parent], key, name, type });
  const serviceEnds = (s) => [
    connector(s, `${id[s]}&EXTERNALIN1`, 'NEW-EXT-IN', DM.NEWEXTIN),
    connector(s, `${id[s]}&EXTERNALOUT1`, 'NEW-EXT-OUT', DM.NEWEXTOUT),
    connector(s, `${id[s]}&INPUT1`, 'NEW-IN', DM.NEWIN),
    connector(s, `${id[s]}&OUTPUT1`, 'NEW-OUT', DM.NEWOUT),
  ];
  const out = (s, i) => `51&${id[s]}&OUTPUT${i + 1}`;
  const stream = (i) => `52&${id.client}&DATASTREAM${i + 1}`;
  const link = (source, target) => ({ source, target, isBidirectional: false });
  const streams = [['PumpArrayStream', 'PumpStateArray'], ['PumpStatsStream', 'PumpStats']];
  return {
    name: MODEL,
    description: '',
    ars_properties: { lpPct: 15, rpPct: 30 },
    contents: {
      v: 1,
      objects: [
        node(DM.EXTERNAL, 'sources', 'Sources', null, -340, -200, 110, 60),
        node(DM.SERVICE, 'sense', 'SenseService', SENSE, -340, 0, 170, 120),
        node(DM.SERVICE, 'analyze', 'AnalyzeService', ANALYZE, 40, 0, 280, 360),
        ...(client ? [node(DM.CLIENT, 'client', 'AnalyzeReportClient', CLIENT, 420, 120, 200, 120)] : []),
        ...(repair ? [node(DM.SERVICE, 'repair', 'RepairService', REPAIR, 420, -120, 170, 120)] : []),
      ],
      connectors: [
        connector('sources', `${id.sources}&EXTOUTBOUND1`, 'EXTOUTBOUND', DM.EXTOUT),
        connector('sources', `${id.sources}&EXTINBOUND1`, 'EXTINBOUND', DM.EXTIN),
        ...serviceEnds('sense'),
        connector('sense', `${id.sense}&EXTERNALIN2`, 'Sources', DM.FROMEXT),
        connector('sense', `${id.sense}&EXTERNALIN3`, 'Sources', DM.FROMEXT),
        connector('sense', out('sense', 0), 'PumpEvent', DM.OUT),
        ...serviceEnds('analyze'),
        connector('analyze', `51&${id.analyze}&INPUT1`, 'PumpEvent', DM.IN),
        ...outs.map((name, i) => connector('analyze', out('analyze', i), name, DM.OUT)),
        ...(client ? [connector('client', `${id.client}&DATASTREAM1`, 'NEW-DS', DM.NEWSTREAM), ...streams.map(([name], i) => connector('client', stream(i), name, DM.STREAM))] : []),
        ...(repair ? [...serviceEnds('repair'), connector('repair', `51&${id.repair}&INPUT1`, 'PumpFailure', DM.IN)] : []),
      ],
      links: [
        link(`${id.sources}&EXTOUTBOUND1`, `${id.sense}&EXTERNALIN2`),
        link(`${id.sources}&EXTOUTBOUND1`, `${id.sense}&EXTERNALIN3`),
        link(out('sense', 0), `51&${id.analyze}&INPUT1`),
        ...(client ? streams.map(([, event], i) => link(out('analyze', outs.indexOf(event)), stream(i))) : []),
        ...(repair ? [link(out('analyze', outs.indexOf('PumpFailure')), `51&${id.repair}&INPUT1`)] : []),
      ],
      prefs: { scaleAndTranslationState: { scale: 0.8, translate: [420, 260], lastZoomRequest: 0 } },
    },
    serviceEventRoutes: [
      { eventSource: { serviceName: SENSE, eventTypeName: 'PumpEvent' }, eventTarget: { serviceName: ANALYZE, eventTypeName: 'PumpEvent' } },
      ...(repair ? [{ eventSource: { serviceName: ANALYZE, eventTypeName: 'PumpFailure' }, eventTarget: { serviceName: REPAIR, eventTypeName: 'PumpFailure' } }] : []),
    ],
  };
}

// ---------- client ----------

const THEME = {
  name: 'light',
  label: 'Light',
  backgroundColor: '#ffffff',
  foregroundColor: '#566076',
  borderColor: '#d3d6db',
  cardAccentColor: '#ffffff',
  cardColor: '#3c424d',
  titleBarColor: '#dddddd',
  titleForegroundColor: '#1f1d17',
  dataInputColor: '#ffffff',
  dataDisplayColor: '#ffffff',
  dataDisplayColors: ['#3cbce1', '#996db8', '#86d557', '#ff9800', '#425b71', '#cc467c', '#01aa93', '#ffca28', '#f583a9', '#1c84d4', '#ff6767', '#4caf50'],
  bgImgRepeat: 'no-repeat',
  bgImgPosition: 'center',
  bgImgSize: 'auto',
};

/** Shows the latest reading of every pump; the same code runs when the page starts and when the button is clicked. */
const REFRESH_TABLE = `// HoldState keeps the array that makePumpArray built: one row per pump (nothing before the first event).
client.execute({}, "${ANALYZE}.HoldStateStateGet_PumpEvent",
    function (rows) {
        client.getWidget("PumpTable").dataArray = rows || [];
    },
    function (errors) {
        client.showHttpErrors(errors, "Reading the state of the pumps");
    });`;

const SHOW_PUMP = `// "parameters" is the table row that was clicked.
this.data.CurrentId = parameters.PumpId;

// Every 5 seconds, pass this pump's latest reading to the gauges. On End stops the timer.
client.data.intervalID = client.setInterval(function () {
    client.execute({partitionKey: parameters.PumpId}, "${ANALYZE}.AccumulatorStateGet_PumpEvent",
        function (reading) {
            if (reading) client.sendClientEvent("CurrentPumpStatusStream", reading);
        },
        function (errors) {
            client.showHttpErrors(errors, "Reading the state of " + parameters.PumpId);
        });
}, 5000);`;

/** AnalyzeReportClient after a stage (f62-client, f62-start, f62-details, f62-connect). */
function pumpClient(stage) {
  const at = ['f62-client', 'f62-start', 'f62-details', 'f62-connect'].indexOf(stage);
  const [start, details, connect] = [at >= 1, at >= 2, at >= 3];
  const streamId = (name) => uuid(`client/${name}`);
  const widget = (type, name, x, y, more = {}) => ({
    type,
    name,
    uuid: uuid(`client/widget/${name}`),
    v: 19,
    ...(x === null ? {} : { x, y }),
    ...(more.w ? { w: more.w } : {}),
    ...(more.h ? { h: more.h } : {}),
    borderColor: 'Default',
    heightPolicy: more.h ? 'explicit' : 'naturalSize',
    widthPolicy: more.w ? 'explicit' : 'naturalSize',
    vertGravity: 'center',
    horzGravity: 'center',
    row: -1,
    column: -1,
    ...more,
  });
  const bound = (stream, more = {}) => ({ dataType: null, operation: 'insert', ...(stream ? { dataStreamUUID: streamId(stream) } : {}), dataStreamGroupedByFiltersString: '', ...more });
  const text = (name, x, y, value) => widget('StaticText', name, x, y, { text: value, fontSize: 'default', fontFamily: 'default', fontStyle: 'default', fontWeight: 'default', backgroundColor: 'transparent' });
  const bars = (name, x, property, thresholdValue) =>
    widget('BarChart', name, x, 345, {
      w: 340,
      h: 240,
      borderThickness: 1,
      ...bound('PumpStatsStream', { naturalKey: null }),
      displayThreshold: 'Yes',
      thresholdValue,
      hasGridLines: false,
      showIn3D: false,
      showTrue3D: true,
      xAxisTimetamp: false,
      axisAutoRange: false,
      title: null,
      zingChartConfig: null,
      yAxisProperty: 'PumpId',
      xAxisProperties: [{ type: property, label: property, selected: false, dataType: 'Real' }],
    });
  const gauge = (name, x, property, minimum, low, medium, high, maximum) =>
    widget('Gauge', name, x, 95, {
      w: 170,
      h: 170,
      borderThickness: 1,
      ...bound(connect ? 'CurrentPumpStatusStream' : null, { dataStreamProperty: connect ? property : null, naturalKey: null, naturalKeyValue: null }),
      minimum,
      maximum,
      lowZones: low,
      mediumZones: medium,
      highZones: high,
      title: null,
    });
  const columns = { PumpId: 'String', RPMS: 'Real', RPMSMean: 'Real', RPMSStdDeviation: 'Real', Temp: 'Real', TempMean: 'Real', TempStdDeviation: 'Real' };
  const serviceStream = (name, serviceEventName) => ({
    v: 1,
    uuid: streamId(name),
    name,
    type: 8,
    updateInterval: 60,
    maxRecords: 100,
    isInsertOp: false,
    isUpdateOp: false,
    isDeleteOp: false,
    advancedWhereClause: null,
    property: null,
    sortByProperty: null,
    sortDescending: false,
    dataObjectName: null,
    pauseAtStartup: false,
    service: ANALYZE,
    serviceEventName,
    dataTypeList: [],
  });
  const { service: _s, serviceEventName: _e, ...plain } = serviceStream('CurrentPumpStatusStream', null);
  const page = (bodyChildren, properties = {}) => ({ bodyChildren, footerChildren: [], hasFooter: false, layoutType: 'browser', data: { properties } });

  return {
    name: CLIENT,
    isComponent: false,
    isLaunchable: true,
    targetDevice: 'browser',
    userList: [],
    controllers: {
      client: {},
      dataStream: { PumpArrayStream: {}, PumpStatsStream: {}, ...(connect ? { CurrentPumpStatusStream: {} } : {}) },
      page: {
        ...(start ? { Start: { onStart: REFRESH_TABLE, widgets: { Button1: { onClick: REFRESH_TABLE }, ...(connect ? { PumpTable: { onSelect: 'client.popupPage("PumpDetailsPage", "", extra);' } } : {}) } } } : {}),
        ...(connect ? { PumpDetailsPage: { onStart: SHOW_PUMP, onEnd: 'client.clearInterval(client.data.intervalID);' } } : {}),
      },
      topbar: { widgets: { MenuButton1: { onClick: 'client.goToPage("Start");' } } },
    },
    models: {
      dataObjects: { __GLOBAL__: { properties: {} }, __PARAMETERS__: { properties: {} } },
      dataStreams: [
        serviceStream('PumpArrayStream', 'PumpStateArray'),
        serviceStream('PumpStatsStream', 'PumpStats'),
        ...(connect ? [{ ...plain, type: 5, property: 'PumpId', dataTypeList: [{ type: `${PKG}.PumpStats`, label: null }] }] : []),
      ],
    },
    views: {
      Start: page(
        start
          ? [
              widget('DataTable', 'PumpTable', 30, 20, {
                w: 710,
                ...bound('PumpArrayStream'),
                rowsPerPage: 10,
                columnDescriptors: Object.entries(columns).map(([propertyName, dataType]) => ({ propertyName, title: propertyName, dataType, selected: false, colorRules: null })),
                columnSort: false,
                showPaging: true,
              }),
              bars('BarChart1', 30, 'Temp', 199),
              bars('BarChart2', 400, 'RPMS', 4250),
              widget('Button', 'Button1', 330, 605, { buttonLabel: 'Refresh Table', submitValue: 100 }),
            ]
          : [],
      ),
      ...(details
        ? {
            PumpDetailsPage: page(
              [
                text('StaticText1', 155, 15, 'CurrentPump'),
                widget('InputString', 'CurrentPumpInput', 120, 45, { w: 160, ...(connect ? { binding: 'page.data.CurrentId' } : {}), placeholder: '', optional: true, defaultValue: '', inputType: 'text' }),
                gauge('PumpTempGauge', 20, 'Temp', 0, '0:150', '150:199', '199:250', 250),
                gauge('PumpRPMSGauge', 210, 'RPMS', 2000, '2000:3000', '3000:4250', '4250:4500', 4500),
                text('StaticText2', 85, 275, 'Temp'),
                text('StaticText3', 275, 275, 'RPMS'),
              ],
              connect ? { CurrentId: { type: 'String', defaultLabel: 'CurrentId', defaultValue: '' } } : {},
            ),
          }
        : {}),
    },
    options: {
      v: 5,
      productV: '8.0',
      description: '',
      badgeCount: 0,
      showGridWhileEditing: false,
      hasTopbar: true,
      topbar: {
        type: 'HorizontalLayout',
        name: '_Topbar_',
        uuid: uuid('client/topbar'),
        v: 19,
        borderThickness: 0,
        borderColor: 'Default',
        borderRadius: 0,
        heightPolicy: 'naturalSize',
        widthPolicy: 'sizeToCell',
        vertGravity: 'center',
        horzGravity: 'center',
        vertWeight: 1,
        CSSClass: '',
        horzMargin: 5,
        vertMargin: 5,
        innerMargin: 10,
        packTight: true,
        backgroundColor: 'default',
        children: [widget('MenuButton', 'MenuButton1', null, null, { borderThickness: 0, horzGravity: 'left', backgroundColor: 'transparent', text: 'Start', glyphIcon: 'glyphicon-home' })],
      },
      theme: THEME,
      themeName: 'light',
      showCategoryLayout: true,
      showCategoryButtons: true,
      showCategoryDataDisplay: true,
      showCategoryDataInput: true,
      activeTab: 'edit',
      docAssets: [],
      componentConfiguration: { configurationProperties: [] },
      RELOCATE: [
        { type: 'js', path: 'controllers' },
        { type: 'json', path: 'views' },
        { type: 'jsonObj', path: 'options.topbar' },
      ],
    },
    resourceBinding: { requiredResources: [{ resource: 'services', resourceId: ANALYZE, type: 'subscribes_to' }] },
  };
}

/** The two clients that the technician gets on the phone: empty as the Notify dialog makes them, then finished. */
function mobileClient(name, finished) {
  const widget = (type, id, more = {}) => ({ type, name: id, uuid: uuid(`${name}/${id}`), v: 19, borderColor: 'Default', heightPolicy: 'naturalSize', widthPolicy: 'naturalSize', vertGravity: 'center', horzGravity: 'center', row: -1, column: -1, ...more });
  const text = (id, value) => widget('StaticText', id, { text: value, fontSize: 'default', fontFamily: 'default', fontStyle: 'default', fontWeight: 'default', backgroundColor: 'transparent' });
  const logo = widget('StaticImage', 'Logo', { url: '../cmn/assets/branding/defaultImage1.png', preserveAspectRatio: true, h: 25, heightPolicy: 'explicit', borderRadius: 0, borderThickness: 0 });
  const input = (id, label, binding) => widget('InputInteger', id, { label, binding, isReadOnly: true, optional: true, placeholder: '', widthPolicy: 'sizeToCell', minValue: 0, maxValue: 10000 });
  const stream = { v: 1, uuid: uuid(`${name}/stream`), name: 'Pump', type: 5, updateInterval: 60, maxRecords: 100, isInsertOp: false, isUpdateOp: false, isDeleteOp: false, advancedWhereClause: null, property: null, sortByProperty: null, sortDescending: false, dataObjectName: null, pauseAtStartup: false, dataTypeList: [{ type: `${PKG}.PumpFailureInstance`, label: null }] };
  const request = [logo, text('RequestTitle', 'Pump ${Pump.PumpId} is failing'), text('RequestTemp', 'Temperature: ${Pump.Temp}'), text('RequestRPMS', 'RPMS: ${Pump.RPMS}')];
  const details = [
    logo,
    text('PumpString', 'Pump'),
    input('TempInput', 'Temperature', 'client.data.CurrentPump.Temp'),
    input('RPMSInput', 'RPMS', 'client.data.CurrentPump.RPMS'),
    widget('DynamicMapViewer', 'PumpLocationMap', { h: 200, widthPolicy: 'sizeToCell', heightPolicy: 'explicit', dataType: null, operation: 'insert', dataStreamUUID: stream.uuid, dataStreamGroupedByFiltersString: '', dataStreamProperty: 'OutdoorLocation', labelProperty: 'Address', naturalKey: null, mapType: 'roadmap', fixedCenter: 0, showPointsOfInterest: false }),
  ];
  const isDetails = name === DETAILS;
  // The Notify task's dialog makes a placeholder client with a Submit button in its footer.
  const button = widget('Button', 'Button1', { widthPolicy: 'sizeToCell', buttonLabel: !finished ? 'Submit' : isDetails ? 'Pump is repaired' : 'Accept Job', submitValue: 100 });
  const { type: role, ...failure } = { type: `${PKG}.PumpFailureInstance`, properties: { Address: 'String', IndoorLocation: 'GeoJSON', OutdoorLocation: 'GeoJSON', PumpId: 'String', RPMS: 'Integer', Temp: 'Integer', Time: 'DateTime' } };
  const startsAs = { String: '', Integer: 0, DateTime: '' };
  const typedObject = { properties: Object.fromEntries(Object.entries(failure.properties).map(([n, type]) => [n, { type, defaultLabel: n, ...(type in startsAs ? { defaultValue: startsAs[type] } : {}) }])), type: role };
  return {
    name,
    isComponent: false,
    isLaunchable: false,
    targetDevice: 'mobile',
    userList: [],
    controllers: { client: {}, dataStream: finished && isDetails ? { Pump: {} } : {}, page: finished && isDetails ? { Start: { onStart: SHOW_FAILURE } } : {} },
    models: {
      dataObjects: {
        __GLOBAL__: { properties: finished && isDetails ? { CurrentPump: { type: 'TypedObject', defaultLabel: 'CurrentPump', typedObject } } : {} },
        __PARAMETERS__: { properties: {} },
      },
      dataStreams: finished && isDetails ? [stream] : [],
    },
    views: { Start: { bodyChildren: finished ? (isDetails ? details : request) : [], footerChildren: [button], hasFooter: true, layoutType: 'mobile', data: { properties: {} } } },
    options: { v: 5, productV: '8.0', description: '', badgeCount: 0, showGridWhileEditing: false, theme: THEME, themeName: 'light', activeTab: 'edit', docAssets: [], componentConfiguration: { configurationProperties: [] }, RELOCATE: [{ type: 'js', path: 'controllers' }, { type: 'json', path: 'views' }] },
    resourceBinding: { requiredResources: [] },
  };
}

// ---------- stages ----------

/** What the Design Model writes as the description of an inbound event and its handler. */
const ADDED_BY_MODEL = "This inbound event was added by the Design Modeler 'PumpMonitorDM'.";

const serviceWith = async (c, name, change) => {
  const now = await c.get('services', name);
  const next = c.editable(now, 'services');
  change(next);
  await c.put('services', next);
};

/** Each stage writes what its section adds. A service is saved after its handlers, which makes the server generate its state. */
const STAGES = {
  'f21-project': async (c) => {
    await c.put('projects', {
      name: PROJECT,
      type: 'dev',
      links: [],
      partitions: [],
      resources: [],
      options: {
        v: 6,
        type: 'dev',
        description: '',
        filterBitArray: 'ffffffffffffffffffffffffffffffff',
        showGrid: true,
        isModeloProject: true,
        layoutStyle: 'tile',
        tileRows: 1,
        tileColumns: 1,
        dockSort: 1,
        openFolders: [],
        partitionsSettings: {},
        viewUUID: 'MAINVIEW',
        rootViewFlavor: 5,
        dockCollapsed: { bottom: true, left: false, right: false, top: false, viewtabs: false },
        dockDimensions: { bottom: 200, debug: [0, 0, 0], left: 210, right: 220, top: 0, viewtabs: 0 },
      },
      tools: [{ name: 'Errors', type: 13, isPinned: false }, { name: 'Inactive Panes', type: 99, isPinned: false, dockLocation: 'top' }, { name: 'Project Contents', type: 2, isPinned: false }],
      views: [{ name: 'Project Contents', projectToolKeys: ['errorviewer/Errors', 'tiledock/Inactive Panes', 'list/Project Contents'] }],
    });
  },
  'f21-sources': async (c) => {
    await c.put('sources', mqtt('TempSensorSource', 'temp'));
    await c.put('sources', mqtt('RPMSSensorSource', 'rpms'));
  },
  'f21-schemas': async (c) => {
    // What the IDE makes of a sample event: text (also the time) becomes String, whole numbers become Integer.
    await c.put('types', schema('TempReading', { SensorId: 'String', Temp: 'Integer', Time: 'String' }));
    await c.put('types', schema('RPMSReading', { SensorId: 'String', RPMS: 'Integer', Time: 'String' }));
    await c.put('sources', mqtt('TempSensorSource', 'temp', `${PKG}.TempReading`));
    await c.put('sources', mqtt('RPMSSensorSource', 'rpms', `${PKG}.RPMSReading`));
  },
  'f21-service': async (c) => {
    await c.put('services', service(SENSE));
    await c.put('collaborationtypes', handler(INGEST, upTo(INGEST_TASKS, 'f21-service')));
    await serviceWith(c, SENSE, (s) => (s.internalEventHandlers = [`/collaborationtypes/${INGEST}`]));
  },
  'f23-sensors': async (c) => {
    await c.put('types', { name: `${PKG}.Sensors`, role: 'standard', properties: props({ PumpId: 'String', SensorId: 'String' }) });
    await c.records('Sensors', SENSORS);
  },
  'f32-enrich': async (c) => {
    await c.put('collaborationtypes', handler(INGEST, upTo(INGEST_TASKS, 'f32-enrich')));
  },
  'f32-join': async (c) => {
    await c.put('collaborationtypes', handler(INGEST, upTo(INGEST_TASKS, 'f32-join')));
  },
  'f33-publish': async (c) => {
    await c.put('types', schema('PumpEvent', { PumpId: 'String', RPMS: 'Integer', Temp: 'Integer', Time: 'DateTime' }));
    await serviceWith(c, SENSE, (s) => (s.eventTypes = { ...s.eventTypes, PumpEvent: outbound('PumpEvent') }));
    await c.put('collaborationtypes', handler(INGEST, upTo(INGEST_TASKS, 'f33-publish')));
  },
  'f33-model': async (c) => {
    await c.put('services', service(ANALYZE));
    await c.put('collaborationtypes', { ...handler(HANDLER, [pumpStream('EventStream')]), description: ADDED_BY_MODEL });
    await serviceWith(c, ANALYZE, (s) => {
      s.eventTypes = {
        PumpEvent: {
          description: ADDED_BY_MODEL,
          direction: 'INBOUND',
          eventSchema: `${PKG}.PumpEvent`,
          implementingResource: `/collaborationtypes/${HANDLER}/EventStream`,
          isReliable: false,
        },
      };
    });
    await c.put('designmodels', designModel());
  },
  'f42-details': async (c) => {
    await c.put('types', {
      name: `${PKG}.PumpDetails`,
      role: 'standard',
      properties: props({ PumpId: 'String', IndoorLocation: 'GeoJSON', OutdoorLocation: 'GeoJSON' }),
      indexes: [{ keys: ['PumpId'], options: { unique: true } }],
      naturalKey: ['PumpId'],
    });
    await c.records('PumpDetails', PUMPS);
  },
  'f42-geo': async (c) => {
    await c.put('sources', {
      name: `${PKG}.OpenStreetMapSource`,
      type: 'REMOTE',
      active: true,
      activationConstraint: '',
      messageType: null,
      autoUnwind: false,
      mockProcedures: {},
      config: { passwordType: 'string', accessTokenType: 'string', pollingInterval: 0, uri: 'https://nominatim.openstreetmap.org' },
    });
    const geo = service(GEO, {
      interface: [
        { name: 'OpenStreetMapsReverseGeoCode', description: null, parameters: [param('location', 'GeoJSON')], returnType: { type: 'String', multi: false } },
        { name: 'lookupAddress', description: null, parameters: [param('evt', 'Object')], returnType: { type: 'Object', multi: false } },
      ],
    });
    await c.put('services', geo);
    await c.put('procedures', REVERSE_GEOCODE);
    await c.put('procedures', LOOKUP_ADDRESS);
    await c.resave(GEO);
  },
  'f42-detect': async (c) => {
    await pumpHandler(c, 'f42-detect');
    await serviceWith(c, ANALYZE, (s) => (s.eventTypes.PumpEvent.implementingResource = `/collaborationtypes/${HANDLER}/PumpStatusStream`));
  },
  'f42-address': async (c) => {
    await pumpHandler(c, 'f42-address');
    await c.resave(ANALYZE);
  },
  'f42-failure': async (c) => {
    await c.put('types', schema('PumpFailure', { PumpId: 'String', RPMS: 'Integer', Temp: 'Integer', Time: 'DateTime', Address: 'String', IndoorLocation: 'GeoJSON', OutdoorLocation: 'GeoJSON' }));
    await serviceWith(c, ANALYZE, (s) => (s.eventTypes = { ...s.eventTypes, PumpFailure: outbound('PumpFailure') }));
    // "Create Schema" in the transformation's dialog also enters the new type as the task's schema.
    PUMP_TASKS['f42-address'].find((t) => t[0] === 'Transform')[3].schema = `${PKG}.PumpFailure`;
    await pumpHandler(c, 'f42-failure');
    await c.resave(ANALYZE);
  },
  'f51-statistics': async (c) => {
    await c.put(
      'types',
      schema('PumpStats', { PumpId: 'String', RPMS: 'Real', Temp: 'Real', Time: 'DateTime', RPMSMean: 'Real', RPMSStdDeviation: 'Real', TempMean: 'Real', TempStdDeviation: 'Real' }),
    );
    await serviceWith(c, ANALYZE, (s) => (s.eventTypes = { ...s.eventTypes, PumpStats: outbound('PumpStats') }));
    await pumpHandler(c, 'f51-statistics');
    await c.resave(ANALYZE);
  },
  'f51-state': async (c) => {
    await pumpHandler(c, 'f51-state');
    await c.resave(ANALYZE);
  },
  'f51-fleet': async (c) => {
    await serviceWith(c, ANALYZE, (s) => {
      s.interface = [...s.interface, { name: 'makePumpArray', description: null, parameters: [], returnType: { type: 'Object', multi: true } }];
      s.eventTypes = { ...s.eventTypes, PumpStateArray: outbound('PumpStats') };
    });
    await c.put('procedures', MAKE_PUMP_ARRAY);
    await pumpHandler(c, 'f51-fleet');
    await c.resave(ANALYZE);
  },
  'f62-client': async (c) => {
    await c.put('clients', pumpClient('f62-client'));
    await c.put('designmodels', designModel({ client: true, outs: ['PumpFailure', 'PumpStateArray', 'PumpStats'] }));
  },
  'f62-start': (c) => c.put('clients', pumpClient('f62-start')),
  'f62-details': (c) => c.put('clients', pumpClient('f62-details')),
  'f62-connect': (c) => c.put('clients', pumpClient('f62-connect')),
  'f72-service': async (c) => {
    await c.put('services', service(REPAIR));
    await c.put('collaborationtypes', { ...handler(FAILED, [['EventStream', 'EventStream', [], { inboundResource: 'services', inboundResourceId: REPAIR, eventTypeName: 'PumpFailure' }, 200, 0]]), description: ADDED_BY_MODEL });
    await serviceWith(c, REPAIR, (s) => {
      s.eventTypes = { PumpFailure: { description: ADDED_BY_MODEL, direction: 'INBOUND', eventSchema: `${PKG}.PumpFailure`, implementingResource: `/collaborationtypes/${FAILED}/EventStream`, isReliable: false } };
    });
    await c.put('designmodels', designModel({ client: true, repair: true, outs: ['PumpFailure', 'PumpStateArray', 'PumpStats'] }));
  },
  'f72-types': async (c) => {
    await c.put('types', {
      name: `${PKG}.PumpFailureInstance`,
      role: 'standard',
      properties: props({ Address: 'String', IndoorLocation: 'GeoJSON', OutdoorLocation: 'GeoJSON', PumpId: 'String', RPMS: 'Integer', Temp: 'Integer', Time: 'DateTime' }),
      indexes: [{ keys: ['PumpId'], options: { unique: true } }],
      naturalKey: ['PumpId'],
    });
    await repairHandler(c, 'f72-types');
    await serviceWith(c, REPAIR, (s) => (s.eventTypes.PumpFailure.implementingResource = `/collaborationtypes/${FAILED}/PumpFailureStream`));
  },
  'f72-technicians': async (c) => {
    await c.put('types', { name: `${PKG}.Technicians`, role: 'standard', properties: props({ Location: 'GeoJSON', Name: 'String', UserId: 'String' }) });
    await c.records('Technicians', [{ Name: 'You', UserId: GOLDEN_USER, Location: point(-122.06, 37.91) }]);
    await serviceWith(c, REPAIR, (s) => (s.collaborationStateConfig = { collaboratorRoles: ['tech'], entityRoles: [{ name: 'Pump', type: `${PKG}.PumpFailureInstance` }] }));
    await repairHandler(c, 'f72-technicians');
    await c.resave(REPAIR);
  },
  'f72-notify': async (c) => {
    await c.put('clients', mobileClient(REQUEST, false));
    await repairHandler(c, 'f72-notify');
    await c.resave(REPAIR);
  },
  'f72-close': async (c) => {
    await c.put('clients', mobileClient(DETAILS, false));
    await repairHandler(c, 'f72-close');
    await c.resave(REPAIR);
  },
  'f73-request': (c) => c.put('clients', mobileClient(REQUEST, true)),
  'f73-details': async (c) => {
    await serviceWith(c, REPAIR, (s) => (s.interface = [...s.interface, { name: 'getPumpFailure', description: null, parameters: [{ ...param('pumpId', 'String'), required: true }], returnType: { type: 'Object', multi: false } }]));
    await c.put('procedures', GET_PUMP_FAILURE);
    await c.put('clients', mobileClient(DETAILS, true));
    await c.resave(REPAIR);
  },
  'f73-run': (c) => c.put('procedures', ANSWER_AS_ME),
};

const repairHandler = (c, stage) => c.put('collaborationtypes', { ...handler(FAILED, upTo(REPAIR_TASKS, stage)), description: ADDED_BY_MODEL });

/** The PumpEvent handler at a stage: one straight line until it branches, then a column per branch. */
async function pumpHandler(c, stage) {
  const x = { PumpStatusStream: stage === 'f51-fleet' ? 365 : 250 };
  const tasks = upTo(PUMP_TASKS, stage).map((t) => [...t.slice(0, 4), stage.startsWith('f42') ? 0 : (x[t[0]] ?? t[4]), t[5]]);
  await c.put('collaborationtypes', { ...handler(HANDLER, tasks), description: ADDED_BY_MODEL });
}

// ---------- the test namespace ----------

async function connect() {
  const token = process.env.VANTIQ_INSTALL_TOKEN;
  if (!token) throw new Error('Set VANTIQ_INSTALL_TOKEN to the test namespace (env or tools/.env)');
  const body = await (await fetch(`${SERVER}/authenticate`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const ns = JSON.parse(Buffer.from(String(body.idToken).split('.')[1], 'base64url').toString()).namespace;
  if (ns !== NAMESPACE) throw new Error(`VANTIQ_INSTALL_TOKEN is for namespace ${ns}; this tool only works in ${NAMESPACE}`);

  const out = path.join(os.tmpdir(), `coach-pumps-${process.pid}.mjs`);
  const entry = `export * from ${JSON.stringify(path.join(v.REPO_ROOT, 'shell/src/engine/solutions.ts').replaceAll('\\', '/'))};`;
  await esbuild.build({ stdin: { contents: entry, resolveDir: v.REPO_ROOT }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
  const S = await import(`file://${out.replaceAll('\\', '/')}`);
  fs.rmSync(out, { force: true });

  const rest = v.createClient(SERVER, token);
  const own = (id) => id === PROJECT || id.startsWith(`${PKG}.`);
  const c = {
    rest,
    token,
    S,
    editable: S.editable,
    get: (k, id) => rest.selectOne(k === 'designmodels' || k === 'clients' ? `system.${k}` : k, id),
    upsert: (k, d) => rest.upsert(k, d),
    remove: (k, id) => rest.removeOne(k, id),
    /** Everything of the package (and the project), by kind. */
    async list(kind) {
      if (kind === 'projects') return [await c.get('projects', PROJECT)].filter(Boolean);
      const where = kind === 'procedures' ? { $or: [{ name: IN_PACKAGE }, { serviceName: IN_PACKAGE }] } : { name: IN_PACKAGE };
      return (await rest.select(kind, { where })).filter((r) => own(c.id(kind, r)));
    },
    /** A service procedure's `name` is the short one. */
    id: (kind, r) => (kind === 'procedures' && r.serviceName && !r.name.startsWith(r.serviceName) ? `${r.serviceName}.${r.name}` : r.name),
    async put(kind, definition) {
      const id = typeof definition === 'string' ? '' : definition.name;
      if (id && !own(id)) throw new Error(`Not writing ${kind}/${id}: outside ${PKG}`);
      for (let attempt = 1; ; attempt++) {
        try {
          const done = await rest.upsert(kind, definition);
          await c.settled();
          return done;
        } catch (e) {
          // A resource that is still compiling refuses the next write.
          if (attempt >= 5 || !/pending|occ|concurren|version/i.test(e.message)) throw e;
          await wait(2000);
        }
      }
    },
    async resave(name) {
      await c.put('services', c.editable(await c.get('services', name), 'services'));
    },
    async records(type, rows) {
      const T = `${PKG}.${type}`;
      for (const row of rows) await rest.insert(T, row);
      c.recorded.push({ type: T, rows });
    },
    recorded: [],
    /** Wait until every handler has been compiled. */
    async settled() {
      for (let i = 0; i < 60; i++) {
        const states = await rest.select('collaborationtypes', { where: { name: IN_PACKAGE }, props: ['name', 'currentState'] });
        if (!states.some((s) => s.currentState?.code === 'pending')) return;
        await wait(1000);
      }
      throw new Error('A handler is still compiling after a minute');
    },
    async errors() {
      const bad = [];
      for (const k of ['sources', 'types', 'services', 'collaborationtypes', 'procedures', 'rules', 'clients', 'designmodels'])
        for (const r of await c.list(k)) {
          const e = (r.vailErrors || []).filter((x) => (x.severity || 'ERROR') === 'ERROR');
          if (e.length) bad.push(`${k}/${c.id(k, r)}: ${e[0].error?.message || e[0].message || JSON.stringify(e[0])}`.slice(0, 400));
          if (k === 'collaborationtypes' && r.currentState?.code !== 'complete') bad.push(`${k}/${r.name}: ${JSON.stringify(r.currentState)}`);
        }
      return bad;
    },
    async settledErrors() {
      let bad = [];
      for (let i = 0; i < 8; i++) {
        bad = await c.errors();
        if (!bad.length) return bad;
        await wait(2500);
      }
      return bad;
    },
  };
  return c;
}

async function clean(c) {
  await c.rest.removeOne('projects', PROJECT).catch(() => null);
  let left = [];
  for (let pass = 0; pass < 8; pass++) {
    left = [];
    for (const kind of KINDS) for (const r of await c.list(kind)) left.push({ kind, id: c.id(kind, r) });
    if (!left.length) break;
    for (const { kind, id } of left) await c.rest.removeOne(kind, id).catch(() => null); // some only go once others are gone
  }
  console.log(left.length ? `  ✗ left after cleaning: ${left.map((x) => `${x.kind}/${x.id}`).join(', ')}` : '  ✓ nothing left of the application');
}

/** A definition as another namespace can take it: without a type's storage and system properties, and a procedure's parse tree. */
function portable(c, kind, o) {
  const { rules, ...d } = c.editable(o, kind);
  if (kind !== 'types') return d;
  const { storageName, namespace, events, ...rest } = d;
  rest.properties = Object.fromEntries(Object.entries(rest.properties).filter(([, p]) => !p.system));
  return rest;
}

const isGenerated = (kind, r, services) =>
  kind === 'procedures' ? !!(r.isGenerated || r.ars_properties?.isGenerated) : kind === 'types' && services.some((s) => r.name === s.globalType || r.name === s.partitionedType);

/** Every resource of the application as it is on the server: what the learner makes, and what the server generates from it. */
async function snapshot(c) {
  const made = new Map();
  const generated = [];
  const services = await c.list('services');
  for (const kind of RECORDED)
    for (const r of await c.list(kind)) {
      const id = c.id(kind, r);
      if (isGenerated(kind, r, services)) generated.push({ kind, id });
      else made.set(`${kind}/${id}`, { kind, id, definition: portable(c, kind, await c.get(kind, id)) });
    }
  return { made, generated };
}

/** The project lists every resource; the IDE keeps that list for the learner, so it is recorded only in the first stage. */
async function listInProject(c) {
  const items = [];
  for (const kind of ['types', 'sources', 'collaborationtypes', 'clients', 'services', 'designmodels']) for (const r of await c.list(kind)) items.push({ kind, id: r.name });
  await c.S.listInProject(c, PROJECT, items);
  const p = await c.get('projects', PROJECT);
  const have = new Set(p.resources.map((r) => r.resourceReference));
  const procs = (await c.list('procedures')).map((r) => c.id('procedures', r)).filter((id) => !have.has(`/procedures/${id}`));
  if (procs.length)
    await c.rest.upsert('projects', {
      ...c.editable(p, 'projects'),
      resources: [
        ...p.resources,
        ...procs.map((id) => ({
          name: id,
          label: id,
          type: 3,
          resourceReference: `/procedures/${id}`,
          packageName: PKG,
          serviceName: id.split('.').at(-2),
          procedureName: id.split('.').at(-1),
          timestamp: new Date().toISOString(),
        })),
      ],
    });
}

async function build(c) {
  const from = opt('--from');
  if (!from) console.log('\nStart clean');
  if (!from) await clean(c);
  const last = opt('--to');
  const stages = [];
  let before = from ? (await snapshot(c)).made : new Map();
  for (const [id, run] of Object.entries(STAGES)) {
    if (from && Object.keys(STAGES).indexOf(id) < Object.keys(STAGES).indexOf(from)) continue;
    c.recorded = [];
    await run(c);
    const bad = await c.settledErrors();
    if (id !== 'f21-project') await listInProject(c);
    const { made, generated } = await snapshot(c);
    const changed = [...made].filter(([k, x]) => (k.startsWith('projects/') ? !before.has(k) : stable(before.get(k)?.definition) !== stable(x.definition))).map(([, x]) => x);
    const removed = [...before].filter(([k]) => !made.has(k)).map(([, x]) => ({ kind: x.kind, id: x.id }));
    const resave = [...new Set(changed.filter((x) => x.kind === 'collaborationtypes').map((x) => [SENSE, ANALYZE, REPAIR].find((s) => x.id.startsWith(`${s}.`))))];
    stages.push({ id, changed, removed, records: c.recorded, resave, generated });
    console.log(`  ${bad.length ? '✗' : '✓'} ${id}: ${changed.map((x) => `${x.kind}/${x.id.replace(`${PKG}.`, '')}`).join(', ')}${generated.length ? ` (+${generated.length} generated)` : ''}${bad.map((b) => `\n      ${b}`).join('')}`);
    if (bad.length) process.exitCode = 1;
    before = made;
    if (id === last) break;
  }
  await setSources(c, false);
  if (!last && !from) {
    fs.writeFileSync(OUT, `${JSON.stringify(stages, null, 1)}\n`);
    console.log(`\n  ✓ ${path.relative(v.REPO_ROOT, OUT)} ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, ${stages.length} stages`);
  }
}

/**
 * What a service's recorded definition holds without the parts the server generates from its handlers: the state types, and
 * the interface entries and schedules of the generated procedures. This is what a fresh namespace accepts.
 */
function authored(kind, definition) {
  if (kind !== 'services') return definition;
  const { globalType, partitionedType, ...d } = definition;
  const generated = new Set(d.interface.filter((i) => i.isGenerated).map((i) => i.name));
  return { ...d, interface: d.interface.filter((i) => !i.isGenerated), scheduledProcedures: Object.fromEntries(Object.entries(d.scheduledProcedures || {}).filter(([n]) => !generated.has(n))) };
}

const SUMMARY = {
  'f21-project': ['Creates the empty project PumpMonitorProject.'],
  'f21-sources': ['Creates the two MQTT sources with your user id in their topics.'],
  'f21-schemas': ['Creates the schema types TempReading and RPMSReading and sets them on the sources.'],
  'f21-service': ['Creates SenseService and its event handler with one event stream per source.', 'collaborationtypes', 'SenseService.IngestSensorEventsVEH'],
  'f23-sensors': ['Creates the type Sensors with its ten records.', 'types', 'Sensors'],
  'f32-enrich': ['Adds EnrichTemp and EnrichRPMS to the event handler.', 'collaborationtypes', 'SenseService.IngestSensorEventsVEH'],
  'f32-join': ['Adds JoinStreams and TransformEvents to the event handler.', 'collaborationtypes', 'SenseService.IngestSensorEventsVEH'],
  'f33-publish': ['Creates the schema type PumpEvent and publishes the events from SenseService.', 'collaborationtypes', 'SenseService.IngestSensorEventsVEH'],
  'f33-model': ['Creates AnalyzeService and the Design Model that connects it to SenseService.', 'designmodels', 'PumpMonitorDM'],
  'f42-details': ['Creates the type PumpDetails with its five records.', 'types', 'PumpDetails'],
  'f42-geo': ['Creates the OpenStreetMap source and GeoService with its two procedures.', 'services', 'GeoService'],
  'f42-detect': ['Adds SplitByPump and PumpStatusCheck to the PumpEvent handler.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f42-address': ['Adds AddDetails, AddressLookup and Transform to the PumpEvent handler.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f42-failure': ['Creates the schema type PumpFailure and publishes the failures.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f51-statistics': ['Adds the statistics tasks to the PumpEvent handler and creates the type PumpStats.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f51-state': ['Adds Accumulator and publishes the statistics.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f51-fleet': ['Creates makePumpArray and holds its result in state.', 'collaborationtypes', 'AnalyzeService.PumpEvent'],
  'f62-client': ['Creates the client AnalyzeReportClient with its data streams, on the Design Model.', 'clients', 'AnalyzeReportClient'],
  'f62-start': ['Builds the Start page: table, charts and the refresh button.', 'clients', 'AnalyzeReportClient'],
  'f62-details': ['Adds the page PumpDetailsPage with its gauges.', 'clients', 'AnalyzeReportClient'],
  'f62-connect': ['Connects the two pages.', 'clients', 'AnalyzeReportClient'],
  'f72-service': ['Creates RepairService on the Design Model and connects it to PumpFailure.', 'designmodels', 'PumpMonitorDM'],
  'f72-types': ['Creates the type PumpFailureInstance and stores every failure in it.', 'collaborationtypes', 'RepairService.PumpFailure'],
  'f72-technicians': ['Creates the type Technicians with a record for you, the roles, and the tasks that find the technicians nearby.', 'collaborationtypes', 'RepairService.PumpFailure'],
  'f72-notify': ['Adds the tasks that ask the technicians and take the first one, with an empty client for the request.', 'collaborationtypes', 'RepairService.PumpFailure'],
  'f72-close': ['Adds the tasks that send the details and close the collaboration, with an empty client for the details.', 'collaborationtypes', 'RepairService.PumpFailure'],
  'f73-request': ['Builds the client for the repair request.', 'clients', 'PumpRepairRequestClient'],
  'f73-details': ['Creates getPumpFailure and builds the client for the details.', 'clients', 'PumpRepairDetailsClient'],
  'f73-run': ['Creates the procedure answerAsMe, which stands in for the mobile app.', 'procedures', 'answerAsMe'],
};

/** The solution.json of every Foundations lab: what each stage adds to the one before it, as operations. */
function solutions() {
  const was = new Map();
  const lessons = {};
  for (const stage of JSON.parse(fs.readFileSync(OUT, 'utf8').replaceAll(GOLDEN_USER, '${userId}'))) {
    const ops = [];
    for (const { kind, id, definition } of stage.changed) {
      const key = `${kind}/${id}`;
      const { name, ...def } = kind === 'procedures' ? { script: definition.script } : authored(kind, definition);
      const before = was.get(key);
      const changed = Object.fromEntries(Object.entries(def).filter(([k, x]) => !before || stable(before[k]) !== stable(x)));
      was.set(key, def);
      const op = { kind, id };
      if (!before) op.create = def;
      // Where a learner may have done half of it: the parts the section is about, as they should be.
      const { eventTypes, active, ...rest } = changed;
      if (kind === 'services') {
        // Also for a service the section creates: the learner may have made it already, without its events and procedures.
        if (Object.keys(eventTypes || {}).length) op.merge = { eventTypes };
        if (rest.interface?.length) op.put = { interface: rest.interface };
        if (rest.collaborationStateConfig) op.put = { ...op.put, collaborationStateConfig: rest.collaborationStateConfig };
      } else if (kind === 'sources') op.merge = { ...(rest.type ? { type: rest.type } : {}), ...(rest.config ? { config: rest.config } : {}), ...(rest.messageType ? { messageType: rest.messageType } : {}) };
      else if (kind === 'types') {
        // Merged, not replaced: the server adds system properties to a standard type.
        const { properties, ...other } = rest;
        if (properties) op.merge = { properties };
        if (Object.keys(other).length) op.put = other;
      } else if (kind !== 'projects' && Object.keys(rest).length) op.put = rest;
      if (op.create || op.put || op.merge) ops.push(op);
    }
    for (const { type, rows } of stage.records) ops.push({ kind: 'records', id: type, rows });
    for (const id of stage.resave) ops.push({ kind: 'services', id, resave: true });
    const [summary, kind, open] = SUMMARY[stage.id];
    lessons[stage.id] = { summary, ...(open ? { open: { kind, id: `${PKG}.${open}` } } : {}), ops };
  }
  const labs = { f21: '2-1', f23: '2-3', f32: '3-2', f33: '3-3', f42: '4-2', f51: '5-1', f62: '6-2', f72: '7-2', f73: '7-3' };
  for (const [prefix, lab] of Object.entries(labs)) {
    const mine = Object.fromEntries(Object.entries(lessons).filter(([id]) => id.startsWith(`${prefix}-`)));
    const file = path.join(v.REPO_ROOT, 'content', 'labs', `foundations-${lab}`, 'solution.json');
    fs.writeFileSync(file, `${JSON.stringify({ comment: 'Generated by tools/pumps.mjs solutions from tools/pumps-stages.json. Do not edit.', lessons: mine }, null, 1)}\n`);
    console.log(`  ✓ foundations-${lab}/solution.json: ${Object.keys(mine).length} sections, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
  }
}

/** Build the application from pumps-stages.json alone, with the shell's own applySolution, and compare every stage. */
async function replay(c) {
  console.log('\nStart clean');
  await clean(c);
  const last = opt('--to');
  const want = new Map();
  const api = {
    get: c.get,
    // A procedure is written as its VAIL source; a service keeps what the server has generated for it so far.
    upsert: async (kind, d) => {
      if (kind === 'procedures') return c.put(kind, d.script);
      if (kind !== 'services') return c.put(kind, d);
      const now = await c.get(kind, d.name);
      const generated = (now?.interface || []).filter((i) => i.isGenerated && !d.interface.some((x) => x.name === i.name));
      return c.put(kind, { ...d, interface: [...d.interface, ...generated], scheduledProcedures: { ...d.scheduledProcedures, ...now?.scheduledProcedures } });
    },
    remove: c.remove,
  };
  for (const stage of JSON.parse(fs.readFileSync(OUT, 'utf8'))) {
    const ops = stage.changed.map(({ kind, id, definition }) => ({ kind, id, put: authored(kind, definition) }));
    await c.S.applySolution(api, { ops: [...ops, ...stage.resave.map((id) => ({ kind: 'services', id, resave: true }))] }, [], PROJECT);
    for (const x of stage.removed) await c.remove(x.kind, x.id);
    for (const { type, rows } of stage.records) for (const row of rows) await c.rest.insert(type, row);
    const bad = await c.settledErrors();
    for (const x of stage.changed) want.set(`${x.kind}/${x.id}`, x.definition);
    const { made } = await snapshot(c);
    const same = (a, b) => {
      const plain = (d) => stable({ ...d, interface: [...(d.interface || [])].sort((x, y) => (x.name < y.name ? -1 : 1)) });
      return a && b && plain(a) === plain(b);
    };
    const odd = [...new Set([...want.keys(), ...made.keys()])].filter((k) => !k.startsWith('projects/') && !same(want.get(k), made.get(k)?.definition));
    if (bad.length || odd.length) process.exitCode = 1;
    console.log(`  ${bad.length || odd.length ? '✗' : '✓'} ${stage.id}${bad.map((b) => `\n      ${b}`).join('')}${odd.map((k) => `\n      ${k} differs`).join('')}`);
    if (stage.id === last) break;
  }
  await listInProject(c);
  await setSources(c, false);
}

// ---------- live test ----------

/** Subscribe to what every task of the handlers and every outbound event produces (the IDE's "View Task Events"). */
async function watch(c, paths, onEvent) {
  const ws = new WebSocket(`${SERVER.replace('http', 'ws')}/api/v1/wsock/websocket`);
  const waiting = new Map();
  const send = (id, message) =>
    new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ ...message, parameters: { requestId: id } }));
    });
  ws.onmessage = async (m) => {
    const msg = JSON.parse(typeof m.data === 'string' ? m.data : await m.data.text());
    const id = msg.headers?.['X-Request-Id'] || msg.headers?.['x-request-id'];
    if (msg.status === 100) return onEvent(id, msg.body?.value ?? msg.body);
    const w = waiting.get(id) || waiting.get('login');
    if (msg.status >= 400) w?.reject(new Error(JSON.stringify(msg.body).slice(0, 300)));
    else w?.resolve(msg.body);
  };
  await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = () => reject(new Error('WebSocket failed')))));
  await send('login', { op: 'validate', resourceName: 'system.credentials', object: c.token });
  waiting.delete('login');
  for (const [id, p] of Object.entries(paths)) await send(id, { op: 'subscribe', resourceName: 'events', resourceId: p, accessToken: c.token });
  return () => ws.close();
}

const PUBLISHER = `// Temporary: sends test readings through the MQTT broker.
PACKAGE ${PKG}
import source ${PKG}.TempSensorSource
PROCEDURE GoldenTestPublish(readings Object ARRAY)
for (r in readings) {
    PUBLISH {message: r.message} TO SOURCE TempSensorSource USING {topic: r.topic, qos: "AT_LEAST_ONCE"}
}
return readings.size()
`;

async function setSources(c, active) {
  for (const n of ['TempSensorSource', 'RPMSSensorSource']) {
    const now = await c.get('sources', `${PKG}.${n}`);
    if (now && now.active !== active) await c.put('sources', { ...c.editable(now, 'sources'), active });
  }
}

/** Two pumps for a while: Pump5 runs too fast and too hot, Pump1 is fine. Prints what each task produced. */
async function test(c) {
  const seconds = Number(opt('--seconds') || 10);
  const paths = {};
  for (const h of await c.list('collaborationtypes')) for (const t of Object.keys(h.assembly)) paths[t] = h.assembly[t].pattern === 'Join' ? `/eventstreams/${h.name}.${t}` : `/topics//${h.name}/tasks/${t}`;
  for (const s of await c.list('services')) for (const [e, d] of Object.entries(s.eventTypes || {})) if (d.direction === 'OUTBOUND') paths[`${s.name.split('.').at(-1)}/${e} (outbound)`] = `/services/${s.name}/${e}`;
  const seen = Object.fromEntries(Object.keys(paths).map((p) => [p, []]));
  await setSources(c, true);
  await c.rest.request('POST', 'resources/procedures', { body: PUBLISHER, query: { upsert: 'true' } });
  const stop = await watch(c, paths, (id, value) => seen[id]?.push(value));
  try {
    await wait(4000); // the sources connect
    const topic = (x) => `/pump/training/${GOLDEN_USER}/${x}`;
    const send = (pumps) => {
      const Time = new Date().toISOString();
      const readings = pumps.flatMap(([n, Temp, RPMS]) => [
        { topic: topic('temp'), message: { SensorId: `tempSensor${n}`, Temp, Time } },
        { topic: topic('rpms'), message: { SensorId: `rpmsSensor${n}`, RPMS, Time } },
      ]);
      return c.rest.execute(`${PKG}.GoldenTestPublish`, { readings });
    };
    // A Dwell task reports once, and again only after a reading that is fine. The Join pairs a new reading with the oldest
    // one of the other sensor that is at most 11 seconds old, so wait that long before Pump5 gets hot.
    await send([[5, 170, 3500], [1, 170, 3500]]);
    await wait(12000);
    const start = Date.now();
    for (let i = 0; Date.now() - start < seconds * 1000; i++) {
      await send([[5, 210 + (i % 3), 4400 + i], [1, 170 + (i % 3), 3500 + i]]);
      await wait(2000);
    }
    await wait(4000);
  } finally {
    stop();
    await c.rest.removeOne('procedures', `${PKG}.GoldenTestPublish`).catch(() => null);
    await setSources(c, false);
  }
  if (args.includes('--all')) for (const [task, events] of Object.entries(seen)) for (const e of events) console.log(`  ${task}: ${JSON.stringify(e).slice(0, 300)}`);
  for (const [task, events] of Object.entries(seen)) console.log(`  ${task}: ${events.length}${events.length ? `  last ${JSON.stringify(events.at(-1)).slice(0, 700)}` : ''}`);
}

if (cmd === 'test') await test(await connect());
else if (cmd === 'build') await build(await connect());
else if (cmd === 'replay') await replay(await connect());
else if (cmd === 'solutions') solutions();
else if (cmd === 'clean') await clean(await connect());
else {
  console.error('Usage: node tools/pumps.mjs build [--to <stage>] | replay [--to <stage>] | test [--seconds n] [--all] | solutions | clean');
  process.exit(1);
}
