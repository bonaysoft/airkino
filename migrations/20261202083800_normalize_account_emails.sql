-- Better Auth looks accounts up by lowercase email; OIDC-era rows kept the provider's spelling.
-- Runs before the accounts migration builds the unique email index.
UPDATE `users` SET `oidc_email` = lower(trim(`oidc_email`)) WHERE `oidc_email` IS NOT NULL;
