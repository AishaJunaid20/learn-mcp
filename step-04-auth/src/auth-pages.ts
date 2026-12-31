export interface SignedInUserSummary {
	name: string;
	email: string;
}

export interface SelectableOrganizationSummary {
	id: string;
	name: string;
	slug: string;
	role: string;
}

export interface ConsentClientSummary {
	clientId: string;
	clientName: string;
	clientUri?: string;
	tosUri?: string;
	policyUri?: string;
}

export interface ConsentOrganizationSummary {
	id: string;
	name: string;
	role: string;
}

function safeMetadataUrl(raw: string | undefined): string | null {
	if (!raw) {
		return null;
	}
	try {
		const parsed = new URL(raw);
		if (parsed.username !== "" || parsed.password !== "") {
			return null;
		}
		if (parsed.protocol === "https:") {
			return parsed.toString();
		}
		if (
			parsed.protocol === "http:" &&
			(parsed.hostname === "localhost" ||
				parsed.hostname === "127.0.0.1" ||
				parsed.hostname === "[::1]")
		) {
			return parsed.toString();
		}
		return null;
	} catch {
		return null;
	}
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function createNonce(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
}

function htmlResponse(
	html: string,
	nonce: string,
	status = 200,
	referrerPolicy = "strict-origin-when-cross-origin",
): Response {
	const csp = [
		"default-src 'none'",
		`script-src 'nonce-${nonce}'`,
		`style-src 'nonce-${nonce}'`,
		"connect-src 'self'",
		"form-action 'self'",
		"frame-ancestors 'none'",
		"base-uri 'none'",
	].join("; ");

	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff",
			"X-Frame-Options": "DENY",
			"Referrer-Policy": referrerPolicy,
			"Content-Security-Policy": csp,
		},
	});
}

function renderLayout(
	title: string,
	body: string,
	script: string,
	referrerPolicy?: string,
): Response {
	const nonce = createNonce();
	const styles = `
		body { font-family: system-ui, -apple-system, sans-serif; max-width: 420px; margin: 48px auto; padding: 0 16px; color: #1f2937; background: #f9fafb; }
		main { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px; }
		h1 { font-size: 1.35rem; margin: 0 0 16px; }
		label { display: block; font-size: 0.9rem; font-weight: 600; margin-top: 12px; }
		input { width: 100%; box-sizing: border-box; margin-top: 4px; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 1rem; }
		button { width: 100%; margin-top: 18px; padding: 10px; border: 0; border-radius: 6px; background: #111827; color: #ffffff; font-size: 0.95rem; font-weight: 600; cursor: pointer; }
		button:disabled { opacity: 0.6; cursor: wait; }
		.error { margin-top: 12px; padding: 8px 10px; border-radius: 6px; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; font-size: 0.9rem; }
		.hidden { display: none; }
		.meta { font-size: 0.95rem; line-height: 1.5; margin: 0 0 8px; }
		.links { margin-top: 16px; font-size: 0.9rem; text-align: center; }
		.org-option { display: block; padding: 10px 12px; margin-top: 10px; border: 1px solid #d1d5db; border-radius: 6px; cursor: pointer; font-weight: 400; }
		.org-option input { width: auto; margin: 0 8px 0 0; }
		.org-name { font-weight: 600; }
		.org-meta { display: block; margin-top: 4px; margin-left: 22px; font-size: 0.85rem; color: #4b5563; }
		.consent-section { margin-top: 14px; padding: 10px 12px; border: 1px solid #e5e7eb; border-radius: 6px; background: #f9fafb; font-size: 0.9rem; }
		.consent-list { margin: 6px 0 0; padding-left: 18px; }
		.button-secondary { background: #e5e7eb; color: #111827; margin-top: 10px; }
		a { color: #1d4ed8; }
	`;

	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>${escapeHtml(title)}</title>
	<style nonce="${nonce}">${styles}</style>
</head>
<body>
	<main>
		${body}
	</main>
	<script nonce="${nonce}">${script}</script>
</body>
</html>`;

	return htmlResponse(html, nonce, 200, referrerPolicy);
}

const LOGOUT_SCRIPT = `
const logoutButton = document.getElementById("logout-button");
const errorBox = document.getElementById("error-box");

function showError(message) {
	if (!errorBox) return;
	errorBox.textContent = message;
	errorBox.classList.remove("hidden");
}

logoutButton?.addEventListener("click", async () => {
	logoutButton.disabled = true;
	if (errorBox) errorBox.classList.add("hidden");
	try {
		const res = await fetch("/api/auth/sign-out", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({}),
		});
		if (!res.ok) {
			showError("Could not log out. Please try again.");
			logoutButton.disabled = false;
			return;
		}
		window.location.assign("/login");
	} catch {
		showError("Network error while logging out. Please try again.");
		logoutButton.disabled = false;
	}
});
`;

function renderSignedInPage(user: SignedInUserSummary): Response {
	const safeName = escapeHtml(user.name);
	const safeEmail = escapeHtml(user.email);
	const body = `
		<h1>Signed in</h1>
		<p class="meta"><strong>Name:</strong> ${safeName}</p>
		<p class="meta"><strong>Email:</strong> ${safeEmail}</p>
		<div id="error-box" class="error hidden" role="alert"></div>
		<button id="logout-button" type="button">Log out</button>
	`;

	return renderLayout("Account", body, LOGOUT_SCRIPT);
}

export function renderLoginPage(user: SignedInUserSummary | null): Response {
	if (user) {
		return renderSignedInPage(user);
	}

	const body = `
		<h1>Log in</h1>
		<form id="login-form" novalidate>
			<label for="email">Email</label>
			<input id="email" name="email" type="email" autocomplete="email" required />
			<label for="password">Password</label>
			<input id="password" name="password" type="password" autocomplete="current-password" required />
			<div id="error-box" class="error hidden" role="alert"></div>
			<button id="submit-button" type="submit">Log in</button>
		</form>
		<p class="links">Need an account? <a href="/signup">Sign up</a></p>
	`;

	const script = `
const form = document.getElementById("login-form");
const submitButton = document.getElementById("submit-button");
const errorBox = document.getElementById("error-box");

function showError(message) {
	if (!errorBox) return;
	errorBox.textContent = message;
	errorBox.classList.remove("hidden");
}

form?.addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!errorBox || !submitButton) return;
	errorBox.classList.add("hidden");

	const email = String(document.getElementById("email")?.value ?? "").trim();
	const password = String(document.getElementById("password")?.value ?? "");
	if (!email || !password) {
		showError("Please enter both your email and password.");
		return;
	}

	submitButton.disabled = true;
	try {
		const res = await fetch("/api/auth/sign-in/email", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email, password }),
		});
		if (!res.ok) {
			if (res.status === 401 || res.status === 403) {
				showError("Invalid email or password.");
			} else if (res.status === 400 || res.status === 422) {
				showError("Please check your email and password and try again.");
			} else {
				showError("Unable to log in right now. Please try again.");
			}
			submitButton.disabled = false;
			return;
		}
		window.location.assign("/login");
	} catch {
		showError("Network error while logging in. Please try again.");
		submitButton.disabled = false;
	}
});
`;

	return renderLayout("Log in", body, script);
}

export function renderSignupPage(user: SignedInUserSummary | null): Response {
	if (user) {
		return renderSignedInPage(user);
	}

	const body = `
		<h1>Create account</h1>
		<form id="signup-form" novalidate>
			<label for="name">Name</label>
			<input id="name" name="name" type="text" autocomplete="name" required />
			<label for="email">Email</label>
			<input id="email" name="email" type="email" autocomplete="email" required />
			<label for="password">Password</label>
			<input id="password" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required />
			<div id="error-box" class="error hidden" role="alert"></div>
			<button id="submit-button" type="submit">Sign up</button>
		</form>
		<p class="links">Already have an account? <a href="/login">Log in</a></p>
	`;

	const script = `
const form = document.getElementById("signup-form");
const submitButton = document.getElementById("submit-button");
const errorBox = document.getElementById("error-box");

function showError(message) {
	if (!errorBox) return;
	errorBox.textContent = message;
	errorBox.classList.remove("hidden");
}

form?.addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!errorBox || !submitButton) return;
	errorBox.classList.add("hidden");

	const name = String(document.getElementById("name")?.value ?? "").trim();
	const email = String(document.getElementById("email")?.value ?? "").trim();
	const password = String(document.getElementById("password")?.value ?? "");
	if (!name || !email || !password) {
		showError("Please fill in your name, email, and password.");
		return;
	}
	if (password.length < 8 || password.length > 128) {
		showError("Password must be between 8 and 128 characters.");
		return;
	}

	submitButton.disabled = true;
	try {
		const res = await fetch("/api/auth/sign-up/email", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name, email, password }),
		});
		if (!res.ok) {
			let data = null;
			try {
				data = await res.json();
			} catch {
				data = null;
			}
			const safeMessage =
				res.status >= 400 &&
				res.status < 500 &&
				data &&
				typeof data === "object" &&
				typeof data.message === "string" &&
				data.message.length > 0 &&
				data.message.length <= 160
					? data.message
					: "Unable to create account. Please check your details and try again.";
			showError(safeMessage);
			submitButton.disabled = false;
			return;
		}
		window.location.assign("/login");
	} catch {
		showError("Network error while creating your account. Please try again.");
		submitButton.disabled = false;
	}
});
`;

	return renderLayout("Sign up", body, script);
}

export function renderSelectOrganizationPage(
	user: SignedInUserSummary,
	organizations: ReadonlyArray<SelectableOrganizationSummary>,
	activeOrganizationId: string | null,
): Response {
	const safeName = escapeHtml(user.name);
	const safeEmail = escapeHtml(user.email);

	const optionsHtml = organizations
		.map((org) => {
			const isActive = org.id === activeOrganizationId;
			const safeId = escapeHtml(org.id);
			const safeOrgName = escapeHtml(org.name);
			const safeSlug = escapeHtml(org.slug);
			const safeRole = escapeHtml(org.role);
			const checkedAttr = isActive ? " checked" : "";
			const activeBadge = isActive ? " (Active)" : "";

			return `<label class="org-option">
				<input type="radio" name="organizationId" value="${safeId}"${checkedAttr} required />
				<span class="org-name">${safeOrgName}${activeBadge}</span>
				<span class="org-meta">${safeSlug} &middot; role: ${safeRole}</span>
			</label>`;
		})
		.join("\n");

	const formSection =
		organizations.length > 0
			? `<form id="select-org-form" novalidate>
				${optionsHtml}
				<div id="error-box" class="error hidden" role="alert"></div>
				<button id="submit-button" type="submit">Use selected organization</button>
			</form>`
			: `<p class="meta">You do not belong to any organizations yet.</p>
			<div id="error-box" class="error hidden" role="alert"></div>`;

	const body = `
		<h1>Select organization</h1>
		<p class="meta">Signed in as <strong>${safeName}</strong> (${safeEmail})</p>
		${formSection}
		<button id="logout-button" type="button">Log out</button>
	`;

	const script = `
const orgForm = document.getElementById("select-org-form");
const submitButton = document.getElementById("submit-button");
const logoutButton = document.getElementById("logout-button");
const errorBox = document.getElementById("error-box");

function showError(message) {
	if (!errorBox) return;
	errorBox.textContent = message;
	errorBox.classList.remove("hidden");
}

orgForm?.addEventListener("submit", async (event) => {
	event.preventDefault();
	if (!errorBox || !submitButton) return;
	errorBox.classList.add("hidden");

	const selected = orgForm.querySelector('input[name="organizationId"]:checked');
	const organizationId = selected ? String(selected.value ?? "").trim() : "";
	if (!organizationId) {
		showError("Please select an organization.");
		return;
	}

	submitButton.disabled = true;
	try {
		const res = await fetch("/select-organization", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ organizationId }),
		});
		if (!res.ok) {
			if (res.status === 401) {
				window.location.assign("/login");
				return;
			}
			if (res.status === 403) {
				showError("You do not have access to this organization.");
			} else if (res.status === 400 || res.status === 413 || res.status === 415) {
				showError("Invalid organization selection.");
			} else {
				showError("Unable to change organization right now. Please try again.");
			}
			submitButton.disabled = false;
			return;
		}
		window.location.assign("/select-organization");
	} catch {
		showError("Network error while changing organization. Please try again.");
		submitButton.disabled = false;
	}
});

logoutButton?.addEventListener("click", async () => {
	logoutButton.disabled = true;
	if (errorBox) errorBox.classList.add("hidden");
	try {
		const res = await fetch("/api/auth/sign-out", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({}),
		});
		if (!res.ok) {
			showError("Could not log out. Please try again.");
			logoutButton.disabled = false;
			return;
		}
		window.location.assign("/login");
	} catch {
		showError("Network error while logging out. Please try again.");
		logoutButton.disabled = false;
	}
});
`;

	return renderLayout("Select organization", body, script);
}

export function renderConsentErrorPage(message: string, status = 400): Response {
	const nonce = createNonce();
	const styles = `
		body { font-family: system-ui, -apple-system, sans-serif; max-width: 420px; margin: 48px auto; padding: 0 16px; color: #1f2937; background: #f9fafb; }
		main { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 24px; }
		h1 { font-size: 1.35rem; margin: 0 0 12px; }
		p { font-size: 0.95rem; line-height: 1.5; margin: 0 0 12px; }
		a { color: #1d4ed8; }
	`;
	const html = `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<title>Authorization Error</title>
	<style nonce="${nonce}">${styles}</style>
</head>
<body>
	<main>
		<h1>Authorization error</h1>
		<p>${escapeHtml(message)}</p>
		<p><a href="/login">Return to login</a></p>
	</main>
</body>
</html>`;

	return htmlResponse(html, nonce, status, "no-referrer");
}

export function renderConsentPage(input: {
	user: SignedInUserSummary;
	organization: ConsentOrganizationSummary;
	client: ConsentClientSummary;
	scopes: ReadonlyArray<string>;
	resources: ReadonlyArray<string>;
	oauthQuery: string;
	consentContext: string;
}): Response {
	const safeUserName = escapeHtml(input.user.name);
	const safeUserEmail = escapeHtml(input.user.email);
	const safeOrgName = escapeHtml(input.organization.name);
	const safeOrgRole = escapeHtml(input.organization.role);
	const safeClientName = escapeHtml(input.client.clientName);
	const safeClientId = escapeHtml(input.client.clientId);
	const safeOAuthQuery = escapeHtml(input.oauthQuery);
	const safeConsentContext = escapeHtml(input.consentContext);

	const linkItems: Array<string> = [];
	const safeClientUri = safeMetadataUrl(input.client.clientUri);
	if (safeClientUri) {
		linkItems.push(
			`<a href="${escapeHtml(safeClientUri)}" rel="noopener noreferrer">Website</a>`,
		);
	}
	const safeTosUri = safeMetadataUrl(input.client.tosUri);
	if (safeTosUri) {
		linkItems.push(`<a href="${escapeHtml(safeTosUri)}" rel="noopener noreferrer">Terms</a>`);
	}
	const safePolicyUri = safeMetadataUrl(input.client.policyUri);
	if (safePolicyUri) {
		linkItems.push(
			`<a href="${escapeHtml(safePolicyUri)}" rel="noopener noreferrer">Privacy</a>`,
		);
	}
	const clientLinksHtml =
		linkItems.length > 0 ? `<p class="meta">${linkItems.join(" &middot; ")}</p>` : "";

	const scopesHtml =
		input.scopes.length > 0
			? `<ul class="consent-list">${input.scopes.map((scope) => `<li>${escapeHtml(scope)}</li>`).join("")}</ul>`
			: `<p class="meta">No additional scopes requested.</p>`;

	const resourcesHtml =
		input.resources.length > 0
			? `<ul class="consent-list">${input.resources.map((res) => `<li>${escapeHtml(res)}</li>`).join("")}</ul>`
			: `<p class="meta">Default server resource.</p>`;

	const body = `
		<h1>Authorize application</h1>
		<p class="meta"><strong>${safeClientName}</strong> wants to access your account.</p>
		<p class="meta">Client ID: <code>${safeClientId}</code></p>
		${clientLinksHtml}
		<div class="consent-section">
			<p class="meta"><strong>User:</strong> ${safeUserName} (${safeUserEmail})</p>
			<p class="meta"><strong>Organization:</strong> ${safeOrgName} (role: ${safeOrgRole})</p>
		</div>
		<div class="consent-section">
			<strong>Requested scopes</strong>
			${scopesHtml}
		</div>
		<div class="consent-section">
			<strong>Requested resources</strong>
			${resourcesHtml}
		</div>
		<form id="consent-form" novalidate>
			<input id="oauth-query" type="hidden" value="${safeOAuthQuery}" />
			<input id="consent-context" type="hidden" value="${safeConsentContext}" />
			<div id="error-box" class="error hidden" role="alert"></div>
			<button id="approve-button" type="button">Approve</button>
			<button id="deny-button" class="button-secondary" type="button">Deny</button>
		</form>
		<p class="links"><a href="/select-organization">Switch organization</a></p>
	`;

	const script = String.raw`
const approveButton = document.getElementById("approve-button");
const denyButton = document.getElementById("deny-button");
const oauthQueryInput = document.getElementById("oauth-query");
const consentContextInput = document.getElementById("consent-context");
const errorBox = document.getElementById("error-box");

function showError(message) {
	if (!errorBox) return;
	errorBox.textContent = message;
	errorBox.classList.remove("hidden");
}

function setButtonsDisabled(disabled) {
	if (approveButton) approveButton.disabled = disabled;
	if (denyButton) denyButton.disabled = disabled;
}

function isSafeClientRedirect(url) {
	if (typeof url !== "string" || url.length === 0) return false;
	if (url.trim() !== url) return false;
	if (url.startsWith("//") || url.includes("\\")) return false;
	for (let i = 0; i < url.length; i += 1) {
		const code = url.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return false;
	}
	const lower = url.toLowerCase();
	if (
		lower.startsWith("javascript:") ||
		lower.startsWith("data:") ||
		lower.startsWith("vbscript:") ||
		lower.startsWith("file:") ||
		lower.startsWith("blob:")
	) {
		return false;
	}
	return true;
}

async function submitConsent(accept) {
	if (errorBox) errorBox.classList.add("hidden");
	const oauth_query = String(oauthQueryInput?.value ?? "");
	const consent_context = String(consentContextInput?.value ?? "");
	if (!oauth_query || !consent_context) {
		showError("Missing authorization request context.");
		return;
	}

	setButtonsDisabled(true);
	try {
		const res = await fetch("/consent", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ accept, oauth_query, consent_context }),
		});
		let data = null;
		try {
			data = await res.json();
		} catch {
			data = null;
		}
		if (!res.ok) {
			if (res.status === 401) {
				window.location.assign("/login");
				return;
			}
			if (res.status === 409) {
				if (data && data.code === "CONSENT_USED") {
					showError("This authorization request has already been used. Please reload this page and try again.");
				} else if (data && data.code === "ORG_CHANGED") {
					showError("Your active organization changed. Please reload this page and confirm again.");
				} else {
					showError("This authorization request is no longer current. Please reload this page and try again.");
				}
			} else if (res.status === 403) {
				showError("You are no longer authorized for this organization.");
			} else {
				showError("Unable to complete authorization. Please reload this page and try again.");
			}
			setButtonsDisabled(false);
			return;
		}
		if (!data || data.redirect !== true || !isSafeClientRedirect(data.url)) {
			showError("Received an invalid authorization redirect.");
			setButtonsDisabled(false);
			return;
		}
		window.location.assign(data.url);
	} catch {
		showError("Network error while submitting authorization. Please try again.");
		setButtonsDisabled(false);
	}
}

approveButton?.addEventListener("click", () => submitConsent(true));
denyButton?.addEventListener("click", () => submitConsent(false));
`;

	return renderLayout("Authorize application", body, script, "no-referrer");
}
