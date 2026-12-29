// Local QA bridge. No production tokens or external checkout calls.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StudentAcademicProfileController } from '../../src/controllers/student-academic-profile.controller.js';
import { academicProfileInputSchema, type AcademicProfileProjection } from '../../src/services/academic-profile/academic-profile.types.js';
import { loadProgrammeReference, estimateGraduationYear, estimateInputSchema, parseCatalogueQuery, searchProgrammes } from '../../src/services/academic-profile/academic-programme-reference.service.js';
import express from 'express';
import { db } from '../../src/config/database.js';
import { jwtService } from '../../src/services/auth/jwt.service.js';
import { createStudentAcademicProfileRouter } from '../../src/routes/student-academic-profile.routes.js';
import { assessmentQuery, type AssessmentInput } from '../../src/services/verification/awoof-assessment.js';

if (process.env.NODE_ENV !== 'test' || !process.argv[2]) throw Error('Requires test mode and trusted Baci checkout');
const { runCheckout } = await import(pathToFileURL(resolve(process.argv[2], 'tools/awoof-sandbox/checkout.mjs')).href);
const snapshot: AssessmentInput = JSON.parse(readFileSync(0, 'utf8'));
if (!Number.isInteger(snapshot.cohort)) throw Error('No approved session snapshot');
const cart = { merchant: 'ogabassey', currency: 'NGN', fees: 0, items: [{
    product_id: 'qa-ogabassey-accessory', quantity: 1, price: 1000, value: 1000,
    has_assurance: false, assurance_fee: 0, variantAttributes: {}, name: 'QA accessory',
}] };
const sessions = new Map<string, { sid: string; row: AssessmentInput }>();
db.getPool = () => ({
    async query(sql: string, [id, sid]: string[]) {
        const session = sessions.get(id);
        if (!session) throw Error('Unknown local identity');
        if (sql === assessmentQuery && sid === session.sid) return { rows: [session.row] };
        if (sql.includes('FROM users WHERE id = $1')) return { rows: [{ active_session_id: session.sid, deleted_at: null }] };
        throw Error('Unexpected fixture query');
    },
} as never);
const app = express();
const origin = 'http://127.0.0.1:3339';
app.use(express.json());
app.use((req, res, next) => {
    if (req.headers.host !== '127.0.0.1:3339' || (req.headers.origin && req.headers.origin !== origin)) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store').set('X-Frame-Options', 'DENY');
    next();
});
app.get('/', (_req, res) => res.send('<h1>Awoof × Ogabassey sandbox</h1><p>Local drafts from the UNILAG cohort check. No live payments.</p><a href="/qa/saved">Saved profile</a> · <a href="/qa/utme">Computer Science · UTME</a> · <a href="/qa/de">Computer Science · Direct entry</a> · <a href="/qa/sample">Synthetic current student</a>'));
app.get('/qa/:mode', (req, res) => {
    const mode = req.params.mode;
    if (!['saved', 'utme', 'de', 'sample'].includes(mode)) return res.sendStatus(404);
    const cohort = mode === 'sample' ? new Date().getUTCFullYear() - 2 : snapshot.cohort;
    const row: AssessmentInput = mode === 'saved' ? { ...snapshot } : { cohort, entryYear: cohort, programmeId: 'awf-compsci', entryRoute: mode === 'de' ? 'de_200' : 'utme' };
    const userId = randomUUID(), sid = randomUUID();
    sessions.set(userId, { sid, row });
    const accessToken = jwtService.generateAccessToken({ userId, sid, email: 'qa@example.invalid', role: 'student' });
    const session = { v: 1, state: 'active', sessionId: sid, accessToken, refreshToken: randomUUID() };
    res.send('<script>localStorage.setItem("awoof.session.v1",JSON.stringify(' + JSON.stringify(session) + '));location.replace("/student/verification")</script>');
});
app.get('/api/auth/me', (_req, res) => res.json({ success: true, data: { id: '00000000-0000-4000-8000-000000000001', email: 'qa@example.invalid', role: 'student' } }));
app.get('/api/verification/status', (_req, res) => res.json({ data: { universityId: 'unilag', emailDomainApproved: true, eligibility: { eligible: false },
    studentAssurance: { schoolAccountStatus: 'unverified', schoolAccountMethod: null, schoolAccountValidUntil: null, studentStatus: 'pending', enrollmentMethod: null, studentValidUntil: null, reason: 'awaiting_enrollment' },
    notices: { verification: { version: 'test', text: 'Local test' } } } }));
app.get('/api/verification/*path', (_req, res) => res.json({ data: { methods: [], items: [], nextCursor: null } }));
const reference = loadProgrammeReference();
const revisions = new Map<string, number>();
function profile(id: string): AcademicProfileProjection {
    const row = sessions.get(id)!.row;
    return {
        revision: revisions.get(id) ?? 0,
        fields: {
            claimedInstitution: { state: 'unanswered' },
            programme: row.programmeId ? { state: 'supplied', value: { programmeId: row.programmeId, courseLabel: null } } : { state: 'unanswered' },
            entryYear: row.entryYear ? { state: 'supplied', value: row.entryYear } : { state: 'unanswered' },
            entryRoute: row.entryRoute ? { state: 'supplied', value: row.entryRoute } : { state: 'unanswered' },
            expectedGraduationYear: { state: 'unanswered' }, graduationYearOrigin: null, estimateBasis: null, estimateStale: false,
        },
        institution: { displayName: 'University of Lagos', countryCode: 'NG', binding: 'server_bound' },
        institutionConfirmedGraduationYear: null, entryYearSuggestion: null, optionalUnansweredFields: row.programmeId ? [] : ['programme', 'entryYear', 'entryRoute'],
        attentionFields: row.programmeId ? [] : ['programme', 'entryYear', 'entryRoute'], verificationRequirements: [], verificationContinuationAvailable: false,
        assuranceState: 'available', assurance: { schoolAccountStatus: 'unverified', schoolAccountMethod: null,
            schoolAccountValidUntil: null, studentStatus: 'pending', enrollmentMethod: null, studentValidUntil: null, reason: 'awaiting_enrollment' },
        referenceVersion: reference.sourceVersion, estimate: null,
        programmeLabel: reference.programmes.find(p => p.programmeId === row.programmeId)?.label ?? null,
        featureEnabled: true, writeAvailable: true, promptDecision: 'continue',
    };
}
const controller = new StudentAcademicProfileController({
    readAcademicProfile: async id => profile(id),
    searchProgrammes: async (_, query) => searchProgrammes(reference, { ...parseCatalogueQuery(query), countryCode: 'NG' }),
    estimateGraduationYear: async (_, input) => estimateGraduationYear(estimateInputSchema.parse(input), reference, { expectedCountryCode: 'NG' }),
    saveAcademicProfile: async (id, input) => {
        const patch = academicProfileInputSchema.parse(input);
        if (patch.expectedRevision !== profile(id).revision) throw Error('Stale sandbox draft');
        const row = sessions.get(id)!.row;
        if (patch.programme) row.programmeId = patch.programme.state === 'supplied' ? patch.programme.value.programmeId : null;
        if (patch.entryYear) row.entryYear = patch.entryYear.state === 'supplied' ? patch.entryYear.value : null;
        if (patch.entryRoute) row.entryRoute = patch.entryRoute.state === 'supplied' ? patch.entryRoute.value : null;
        revisions.set(id, patch.expectedRevision + 1);
        return profile(id);
    },
});
app.use('/api/students', (req, res, next) => {
    if (!['GET','PUT','POST'].includes(req.method) || !req.path.startsWith('/academic-profile')) return res.sendStatus(404);
    next();
}, createStudentAcademicProfileRouter(controller, { sandboxCheckout: signal => runCheckout(cart, signal, resolve('../..')) }));
app.use('/api', (_req, res) => res.sendStatus(404));
app.use((req, res) => {
    const upstream = request({ hostname: '127.0.0.1', port: 3338, path: req.url, method: req.method, headers: req.headers }, response => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
    });
    upstream.on('error', () => res.end());
    req.pipe(upstream);
});
app.listen(3339, '127.0.0.1').on('upgrade', (req, socket, head) => {
    if (req.headers.origin !== origin || !req.url?.startsWith('/_next/hmr')) return socket.destroy();
    const upstream = request({ hostname: '127.0.0.1', port: 3338, path: req.url, headers: req.headers });
    upstream.on('upgrade', (r, peer, rest) => {
        socket.write('HTTP/1.1 101 Switching Protocols\r\n' + Object.entries(r.headers).map(([k,v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n');
        socket.write(rest);
        peer.write(head);
        peer.on('error', () => socket.destroy());
        socket.on('error', () => peer.destroy());
        socket.pipe(peer).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    upstream.end();
});
setTimeout(() => process.exit(0), 3600000);
