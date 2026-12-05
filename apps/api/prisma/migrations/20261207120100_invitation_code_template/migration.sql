-- The code that, with the invitation's link, lets the invited person accept it.
-- Placeholders: {{code}} {{organizationName}} {{minutes}}
INSERT INTO "notification"."notification_templates"
    ("subject", "channel", "locale", "subject_line", "body", "updated_at")
VALUES
    ('invitation_code', 'email', 'fr',
     'Votre code pour rejoindre {{organizationName}} sur Chantia',
     E'Bonjour,\n\nVoici votre code pour accepter l''invitation de {{organizationName}} :\n\n{{code}}\n\nIl est valable {{minutes}} minutes. Ne le communiquez à personne : Chantia ne vous le demandera jamais par téléphone ni par message.\n\nSi vous n''avez rien demandé, ignorez ce message.\n\n— L''équipe Chantia',
     CURRENT_TIMESTAMP),
    ('invitation_code', 'email', 'ar',
     'رمزك للانضمام إلى {{organizationName}} على Chantia',
     E'مرحبا،\n\nهذا رمزك لقبول دعوة {{organizationName}}:\n\n{{code}}\n\nصالح لمدة {{minutes}} دقيقة. لا تعطه لأي أحد: Chantia لن تطلبه منك أبدا بالهاتف أو برسالة.\n\nإذا لم تطلب شيئا، فتجاهل هذه الرسالة.\n\n— فريق Chantia',
     CURRENT_TIMESTAMP);
