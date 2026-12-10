/** Puts the contact address where a text says `{email}`. */
export const withEmail = (text: string, email: string) => text.replaceAll('{email}', email);

/**
 * The visitor's own mail app, opened on the address with its subject: nothing
 * is sent from the page, and nothing about the visitor is in the link.
 */
export const mailtoOf = (email: string, subject: string) => `mailto:${email}?subject=${encodeURIComponent(subject)}`;
