/**
 * Swagger documentation for Verification Routes
 * 
 * This file contains OpenAPI/Swagger annotations for verification endpoints
 * Used by swagger-jsdoc to generate API documentation
 */

/**
 * @swagger
 * tags:
 *   - name: Verification
 *     description: Student verification endpoints (4-tier system)
 */

/**
 * @swagger
 * /api/verification/methods/{universityId}:
 *   get:
 *     summary: Get available verification methods for a university
 *     tags: [Verification]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: universityId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: University ID
 *         example: 123e4567-e89b-12d3-a456-426614174000
 *     responses:
 *       200:
 *         description: Verification methods retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         universityId:
 *                           type: string
 *                           format: uuid
 *                         methods:
 *                           type: array
 *                           items:
 *                             $ref: '#/components/schemas/VerificationMethod'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/initiate:
 *   post:
 *     summary: Initiate verification process (determines best method)
 *     tags: [Verification]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - universityId
 *               - ndprConsent
 *             properties:
 *               universityId:
 *                 type: string
 *                 format: uuid
 *                 example: 123e4567-e89b-12d3-a456-426614174000
 *               email:
 *                 type: string
 *                 format: email
 *                 example: student@unilag.edu.ng
 *               registrationNumber:
 *                 type: string
 *                 example: 2019/12345
 *               phoneNumber:
 *                 type: string
 *                 pattern: '^\+?[1-9]\d{1,14}$'
 *                 example: +2348012345678
 *               ndprConsent:
 *                 type: boolean
 *                 description: Must be true to proceed
 *                 example: true
 *               studentName:
 *                 type: string
 *                 minLength: 2
 *                 example: John Doe
 *     responses:
 *       200:
 *         description: Verification method determined
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         recommendedMethod:
 *                           type: string
 *                           enum: [portal, email, registration, whatsapp]
 *                         availableMethods:
 *                           type: array
 *                           items:
 *                             type: string
 *                         nextStep:
 *                           type: object
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/email:
 *   post:
 *     summary: Request email verification (sends magic link)
 *     tags: [Verification]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - universityId
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: student@unilag.edu.ng
 *               universityId:
 *                 type: string
 *                 format: uuid
 *                 example: 123e4567-e89b-12d3-a456-426614174000
 *     responses:
 *       200:
 *         description: Magic link sent successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         email:
 *                           type: string
 *                         expiresInMinutes:
 *                           type: integer
 *                           example: 15
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/email/verify:
 *   get:
 *     summary: Verify email via magic link token
 *     tags: [Verification]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *         description: Magic link token from email
 *         example: abc123def456ghi789
 *     responses:
 *       200:
 *         description: Email verified successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         verified:
 *                           type: boolean
 *                         tokens:
 *                           $ref: '#/components/schemas/Tokens'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */

/**
 * @swagger
 * /api/verification/registration:
 *   post:
 *     summary: Check the signed-in student's registration with its configured institution adapter
 *     tags: [Verification]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - registrationNumber
 *               - processingGrantId
 *             properties:
 *               registrationNumber:
 *                 type: string
 *                 example: 2019/12345
 *               processingGrantId:
 *                 type: string
 *                 format: uuid
 *                 description: Current signed-in student's processing-consent grant
 *     responses:
 *       200:
 *         description: Effective eligibility after a strict configured-adapter check
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         eligibility:
 *                           type: object
 *                         reason:
 *                           type: string
 *                           enum: [provider_unknown, provider_unavailable]
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       503:
 *         description: No active supported adapter is configured for the student's institution, or student session validation is unavailable
 */

/**
 * @swagger
 * /api/verification/whatsapp/request:
 *   post:
 *     summary: Request WhatsApp OTP for verification
 *     tags: [Verification]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - phoneNumber
 *               - universityId
 *             properties:
 *               phoneNumber:
 *                 type: string
 *                 pattern: '^\+?[1-9]\d{1,14}$'
 *                 example: +2348012345678
 *               universityId:
 *                 type: string
 *                 format: uuid
 *                 example: 123e4567-e89b-12d3-a456-426614174000
 *     responses:
 *       200:
 *         description: OTP sent successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         phoneNumber:
 *                           type: string
 *                         expiresInMinutes:
 *                           type: integer
 *                           example: 5
 *                         note:
 *                           type: string
 *                           description: Optional note if service not configured
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/whatsapp/verify:
 *   post:
 *     summary: Verify WhatsApp OTP
 *     tags: [Verification]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - phoneNumber
 *               - otp
 *             properties:
 *               phoneNumber:
 *                 type: string
 *                 pattern: '^\+?[1-9]\d{1,14}$'
 *                 example: +2348012345678
 *               otp:
 *                 type: string
 *                 pattern: '^\d{6}$'
 *                 example: "123456"
 *               universityId:
 *                 type: string
 *                 format: uuid
 *                 example: 123e4567-e89b-12d3-a456-426614174000
 *               studentName:
 *                 type: string
 *                 example: John Doe
 *     responses:
 *       200:
 *         description: OTP verified successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         verified:
 *                           type: boolean
 *                         tokens:
 *                           $ref: '#/components/schemas/Tokens'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/status:
 *   get:
 *     summary: Get current verification status for the signed-in student
 *     tags: [Verification]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current verification status retrieved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         emailDomainApproved:
 *                           type: boolean
 *                         mailboxConfirmed:
 *                           type: boolean
 *                         email:
 *                           type: string
 *                           format: email
 *                         universityId:
 *                           type: string
 *                           format: uuid
 *                           nullable: true
 *                         eligibility:
 *                           type: object
 *                           description: Current benefit eligibility; eligible is true only with current enrollment evidence.
 *                         studentAssurance:
 *                           $ref: '#/components/schemas/StudentAssurance'
 *                         guidance:
 *                           type: string
 *                           enum: [incomplete_profile]
 *                           description: Present when the student profile or institution is missing.
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       503:
 *         description: Status temporarily unavailable (or student session validation unavailable); the account stays signed in and the client should retry without assuming a positive state.
 */

/**
 * @swagger
 * /api/verification/status/{studentId}:
 *   get:
 *     summary: Get student verification status
 *     tags: [Verification]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: studentId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Student ID
 *         example: 123e4567-e89b-12d3-a456-426614174000
 *     responses:
 *       200:
 *         description: Verification status retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         status:
 *                           type: object
 *                           properties:
 *                             isVerified:
 *                               type: boolean
 *                             verificationStatus:
 *                               type: string
 *                               enum: [unverified, verified, expired]
 *                             lastVerificationDate:
 *                               type: string
 *                               format: date-time
 *                               nullable: true
 *                             verificationMethod:
 *                               type: string
 *                               enum: [portal, email, registration, whatsapp]
 *                               nullable: true
 *                             expiresAt:
 *                               type: string
 *                               format: date-time
 *                               nullable: true
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */

/**
 * @swagger
 * /api/verification/disclosures:
 *   post:
 *     summary: Record a merchant disclosure consent for the signed-in student
 *     tags: [Verification]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required:
 *               - vendorId
 *               - origin
 *               - purpose
 *               - accepted
 *               - noticeVersion
 *             properties:
 *               vendorId:
 *                 type: string
 *                 format: uuid
 *                 description: Merchant receiving the disclosure
 *               origin:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 2048
 *                 description: Merchant origin the consent is bound to
 *               purpose:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 1024
 *                 description: Consent wording the student approved
 *               accepted:
 *                 type: boolean
 *                 enum: [true]
 *                 description: Must be true to record consent
 *                 example: true
 *               noticeVersion:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 100
 *                 description: Disclosure notice version the student saw
 *               expectedUserId:
 *                 type: string
 *                 format: uuid
 *                 description: Optional session fence. When present it must match the authenticated account; a mid-flight account switch fails the write with 403 instead of recording another account's consent.
 *     responses:
 *       201:
 *         description: Merchant disclosure consent recorded
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   required:
 *                     - success
 *                     - data
 *                   properties:
 *                     data:
 *                       type: object
 *                       additionalProperties: false
 *                       required:
 *                         - grantId
 *                       properties:
 *                         grantId:
 *                           type: string
 *                           format: uuid
 *                           description: Disclosure grant to present at assertion issuance
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Account changed during consent; restart the verification flow
 *       404:
 *         description: Live merchant widget origin not configured
 *       422:
 *         description: Invalid request shape; field validation failure
 *       503:
 *         $ref: '#/components/responses/SessionValidationUnavailable'
 */
