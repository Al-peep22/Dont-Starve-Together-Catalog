const nodemailer = require("nodemailer");

function recoveryMailConfig() {
    const { APP_ORIGIN, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
    if (!APP_ORIGIN || !SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) {
        throw new Error("Account recovery email is not configured.");
    }
    let origin;
    try {
        origin = new URL(APP_ORIGIN);
    } catch (error) {
        throw new Error("APP_ORIGIN must be a valid origin.");
    }
    if (
        origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
        (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))
    ) {
        throw new Error("APP_ORIGIN must be an HTTPS origin (or localhost for development).");
    }
    const port = Number(SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("SMTP_PORT must be a valid port.");
    }
    return { origin: origin.origin, host: SMTP_HOST, port, user: SMTP_USER, password: SMTP_PASSWORD, from: SMTP_FROM };
}

async function sendRecoveryEmail(config, recovery) {
    const transport = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        requireTLS: true,
        auth: { user: config.user, pass: config.password }
    });
    const link = `${config.origin}/pages/profile.html#recover=${recovery.token}`;
    await transport.sendMail({
        from: config.from,
        to: recovery.email,
        subject: "Recover your catalog account",
        text: `Your username is ${recovery.username}.\n\nTo update your credentials, open this link within 30 minutes:\n${link}\n\nIf you did not request this, you can ignore this email.`
    });
}

module.exports = { recoveryMailConfig, sendRecoveryEmail };
