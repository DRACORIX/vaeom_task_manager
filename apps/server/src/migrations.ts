import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Db, now, tx } from "./db.js";

// Règle : migrations append-only, jamais modifiées une fois publiées. C'est ce qui permet 1.2 -> 1.4 sans passer par 1.3.
export const migrations: { id: number; name: string; sql: string; fkOff?: boolean; fkCheck?: string[] }[] = [
  {
    id: 1,
    name: "socle",
    sql: `
      CREATE TABLE users(
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('admin','user')),
        failed_logins INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE sessions(
        id_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf_token TEXT NOT NULL,
        ip TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX sessions_user ON sessions(user_id);
      CREATE TABLE tasks(
        id INTEGER PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK(status IN ('a_faire','en_cours','fait')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX tasks_owner ON tasks(owner_id);
      CREATE TABLE audit(
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL,
        actor TEXT,
        action TEXT NOT NULL,
        ip TEXT,
        detail TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX audit_at ON audit(at);`,
  },
  {
    id: 2,
    name: "parametres",
    sql: `CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  },
  {
    id: 3,
    name: "profil",
    sql: `
      ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN email TEXT;
      CREATE UNIQUE INDEX users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;`,
  },
  {
    // ADR-004 (équipes, droits) et ADR-005 (temps). Types temporels : instant = ISO UTC, date civile = YYYY-MM-DD.
    id: 4,
    name: "equipes-agenda",
    sql: `
      CREATE TABLE teams(
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL                                  -- instant
      );
      CREATE TABLE team_members(
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('responsable','membre')),
        perms INTEGER NOT NULL DEFAULT 1 CHECK(perms BETWEEN 0 AND 63),
        added_at TEXT NOT NULL,                                   -- instant
        PRIMARY KEY(team_id, user_id)
      );
      CREATE INDEX team_members_user ON team_members(user_id);
      ALTER TABLE tasks ADD COLUMN due_date TEXT;                 -- date civile
      ALTER TABLE tasks ADD COLUMN start_at TEXT;                 -- instant
      ALTER TABLE tasks ADD COLUMN end_at TEXT;                   -- instant
      ALTER TABLE tasks ADD COLUMN important INTEGER NOT NULL DEFAULT 0 CHECK(important IN (0,1));
      CREATE INDEX tasks_owner_due ON tasks(owner_id, due_date);
      INSERT OR IGNORE INTO settings(key,value) VALUES('timezone','Europe/Paris');`,
  },
  {
    // Une tâche peut appartenir au calendrier d'une équipe ; les droits viennent alors de team_members.perms.
    id: 5,
    name: "taches-equipe",
    sql: `
      ALTER TABLE tasks ADD COLUMN team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL;
      CREATE INDEX tasks_team_due ON tasks(team_id, due_date);`,
  },
  {
    // Étiquettes personnelles, échéance distincte de la date prévue, durée estimée, rappels, support.
    id: 6,
    name: "etiquettes-rappels-support",
    sql: `
      CREATE TABLE labels(
        id INTEGER PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL COLLATE NOCASE,
        color TEXT NOT NULL,
        icon TEXT NOT NULL,
        pattern TEXT NOT NULL,
        created_at TEXT NOT NULL,                                   -- instant
        UNIQUE(owner_id, name)
      );
      CREATE TABLE task_labels(
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
        PRIMARY KEY(task_id, label_id)
      );
      CREATE INDEX task_labels_label ON task_labels(label_id);
      ALTER TABLE tasks ADD COLUMN deadline_date TEXT;              -- date civile (échéance sans heure)
      ALTER TABLE tasks ADD COLUMN deadline_at TEXT;                -- instant (échéance à heure précise)
      ALTER TABLE tasks ADD COLUMN estimate_minutes INTEGER;
      CREATE TABLE reminders(
        id INTEGER PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        anchor TEXT NOT NULL CHECK(anchor IN ('debut','echeance')),
        offset_minutes INTEGER NOT NULL CHECK(offset_minutes BETWEEN 0 AND 525600),
        urgency TEXT NOT NULL CHECK(urgency IN ('info','normal','urgent')),
        fire_at TEXT,                                               -- instant calculé ; NULL si l'ancre manque
        dismissed_at TEXT,                                          -- instant
        created_at TEXT NOT NULL
      );
      CREATE INDEX reminders_user_fire ON reminders(user_id, fire_at);
      CREATE TABLE tickets(
        id INTEGER PRIMARY KEY,
        author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        subject TEXT NOT NULL,
        category TEXT NOT NULL CHECK(category IN ('question','probleme','idee','compte')),
        status TEXT NOT NULL DEFAULT 'ouvert' CHECK(status IN ('ouvert','en_cours','resolu')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE ticket_messages(
        id INTEGER PRIMARY KEY,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
        author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX ticket_messages_ticket ON ticket_messages(ticket_id);`,
  },
  {
    // Étiquettes v2 (fond, contour, forme et texte séparés, emoji), préférences par personne, absences, annulation et date de fin des tâches.
    id: 7,
    name: "preferences-absences-etiquettes-v2",
    sql: `
      ALTER TABLE labels ADD COLUMN fill TEXT;
      ALTER TABLE labels ADD COLUMN outline TEXT;
      ALTER TABLE labels ADD COLUMN pattern_color TEXT;
      ALTER TABLE labels ADD COLUMN text_color TEXT NOT NULL DEFAULT 'auto';
      ALTER TABLE labels ADD COLUMN emoji TEXT;
      UPDATE labels SET fill = color, pattern = 'aucun', pattern_color = color WHERE pattern = 'plein';
      UPDATE labels SET outline = color, pattern = 'aucun', pattern_color = color WHERE pattern = 'contour';
      UPDATE labels SET pattern_color = color WHERE pattern_color IS NULL;
      CREATE TABLE user_prefs(
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        data TEXT NOT NULL,                                         -- JSON validé par Zod (Preferences)
        updated_at TEXT NOT NULL
      );
      CREATE TABLE absences(
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        start_date TEXT NOT NULL,                                   -- date civile
        end_date TEXT NOT NULL,                                     -- date civile (incluse)
        period TEXT NOT NULL CHECK(period IN ('journee','matin','apres_midi')),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        CHECK(end_date >= start_date)
      );
      CREATE INDEX absences_user_dates ON absences(user_id, start_date, end_date);
      ALTER TABLE tasks ADD COLUMN done_at TEXT;                    -- instant
      ALTER TABLE tasks ADD COLUMN cancelled_at TEXT;               -- instant
      UPDATE tasks SET done_at = updated_at WHERE status = 'fait';`,
  },
  {
    // Rappels v2 (date précise, répétition jusqu'à une date) et suivi des tâches passées non traitées.
    // SQLite ne modifie pas une contrainte CHECK : la table des rappels est recréée, données conservées.
    id: 8,
    name: "rappels-v2-suivi-taches",
    sql: `
      CREATE TABLE reminders_v2(
        id INTEGER PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        anchor TEXT NOT NULL CHECK(anchor IN ('debut','echeance','date')),
        offset_minutes INTEGER NOT NULL DEFAULT 0 CHECK(offset_minutes BETWEEN 0 AND 525600),
        at_local TEXT,                                              -- ancre 'date' : date + heure murale de l'occurrence en cours
        repeat_every TEXT CHECK(repeat_every IN ('jour','semaine','mois')),
        repeat_until TEXT,                                          -- date civile (incluse)
        urgency TEXT NOT NULL CHECK(urgency IN ('info','normal','urgent')),
        fire_at TEXT,
        dismissed_at TEXT,
        created_at TEXT NOT NULL,
        CHECK(anchor <> 'date' OR at_local IS NOT NULL),
        CHECK((repeat_every IS NULL) = (repeat_until IS NULL))
      );
      INSERT INTO reminders_v2(id,task_id,user_id,anchor,offset_minutes,urgency,fire_at,dismissed_at,created_at)
        SELECT id,task_id,user_id,anchor,offset_minutes,urgency,fire_at,dismissed_at,created_at FROM reminders;
      DROP TABLE reminders;
      ALTER TABLE reminders_v2 RENAME TO reminders;
      CREATE INDEX reminders_user_fire ON reminders(user_id, fire_at);
      CREATE TABLE task_reviews(
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        dismissed_at TEXT NOT NULL,                                 -- « Plus tard » sur la question « tâche passée »
        PRIMARY KEY(task_id, user_id)
      );`,
  },
  {
    // Comptes désactivés par l'administrateur (distinct du verrou temporaire anti-force brute) et invitations d'équipe.
    id: 9,
    name: "invitations-desactivation",
    sql: `
      ALTER TABLE users ADD COLUMN disabled_at TEXT;                -- instant ; NULL = actif
      CREATE TABLE team_invitations(
        id INTEGER PRIMARY KEY,
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('responsable','membre')),
        perms INTEGER NOT NULL,
        invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        UNIQUE(team_id, user_id)
      );
      CREATE INDEX team_invitations_user ON team_invitations(user_id);`,
  },
  {
    // Mot de passe temporaire (donné par un admin) à changer à la première connexion.
    id: 10,
    name: "mot-de-passe-temporaire",
    sql: `ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0 CHECK(must_change_password IN (0,1));`,
  },
  {
    // Partage du calendrier personnel avec une personne (invitation à accepter) ; motif d'absence montré au cas par cas.
    id: 11,
    name: "partages-motifs",
    sql: `
      CREATE TABLE calendar_shares(
        id INTEGER PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        grantee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        perms INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        accepted_at TEXT,                                           -- NULL = invitation en attente
        UNIQUE(owner_id, grantee_id),
        CHECK(owner_id <> grantee_id)
      );
      CREATE INDEX calendar_shares_grantee ON calendar_shares(grantee_id);
      CREATE TABLE absence_reason_grants(
        absence_id INTEGER NOT NULL REFERENCES absences(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        CHECK((team_id IS NULL) <> (user_id IS NULL))
      );
      CREATE UNIQUE INDEX absence_reason_team ON absence_reason_grants(absence_id, team_id) WHERE team_id IS NOT NULL;
      CREATE UNIQUE INDEX absence_reason_user ON absence_reason_grants(absence_id, user_id) WHERE user_id IS NOT NULL;`,
  },
  {
    // Sous-administrateurs (ADR-004). Colonne à part : changer le CHECK de users.role imposerait de recréer la table.
    id: 12,
    name: "sous-admins",
    sql: `ALTER TABLE users ADD COLUMN sub_admin INTEGER NOT NULL DEFAULT 0 CHECK(sub_admin IN (0,1));`,
  },
  {
    // Tâches d'équipe attribuées à un membre ; contre-proposition de date en cours (prop_*), à accepter par l'autre partie.
    id: 13,
    name: "attribution",
    sql: `
      ALTER TABLE tasks ADD COLUMN assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE tasks ADD COLUMN assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE tasks ADD COLUMN assign_state TEXT CHECK(assign_state IN ('proposee','acceptee','en_attente'));
      ALTER TABLE tasks ADD COLUMN prop_date TEXT;
      ALTER TABLE tasks ADD COLUMN prop_start TEXT;
      ALTER TABLE tasks ADD COLUMN prop_end TEXT;
      ALTER TABLE tasks ADD COLUMN prop_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX tasks_assignee ON tasks(assignee_id);`,
  },
  {
    // Notifications reçues (invitation, partage, attribution et réponses) ; date d'attribution d'une tâche.
    id: 14,
    name: "notifications",
    sql: `
      ALTER TABLE tasks ADD COLUMN assigned_at TEXT;
      UPDATE tasks SET assigned_at = updated_at WHERE assignee_id IS NOT NULL;
      CREATE TABLE notifications(
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('invitation','partage','attribution','acceptee','date_acceptee','attente','refusee','proposition','replanifiee')),
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE INDEX notifications_user ON notifications(user_id, id);`,
  },
  {
    // Étiquettes d'équipe : une étiquette appartient soit à une personne, soit à une équipe (jamais aux deux).
    // Une tâche d'équipe porte les étiquettes de son équipe ; une tâche personnelle, celles de son propriétaire.
    // Nouveau droit « Gérer les étiquettes » (bit 64) : les responsables l'ont d'office.
    // Reconstruction de tables (contraintes UNIQUE et CHECK) : clés étrangères suspendues puis vérifiées (fkOff).
    id: 15,
    name: "etiquettes-equipe",
    fkOff: true,
    fkCheck: ["labels", "task_labels", "team_members"],
    sql: `
      CREATE TABLE labels_new(
        id INTEGER PRIMARY KEY,
        owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        name TEXT NOT NULL COLLATE NOCASE,
        color TEXT NOT NULL,
        icon TEXT NOT NULL,
        pattern TEXT NOT NULL,
        created_at TEXT NOT NULL,
        fill TEXT,
        outline TEXT,
        pattern_color TEXT,
        text_color TEXT NOT NULL DEFAULT 'auto',
        emoji TEXT,
        CHECK((owner_id IS NULL) <> (team_id IS NULL))
      );
      INSERT INTO labels_new(id,owner_id,team_id,name,color,icon,pattern,created_at,fill,outline,pattern_color,text_color,emoji)
        SELECT id,owner_id,NULL,name,color,icon,pattern,created_at,fill,outline,pattern_color,text_color,emoji FROM labels;
      DROP TABLE labels;
      ALTER TABLE labels_new RENAME TO labels;
      CREATE UNIQUE INDEX labels_owner_name ON labels(owner_id, name) WHERE owner_id IS NOT NULL;
      CREATE UNIQUE INDEX labels_team_name ON labels(team_id, name) WHERE team_id IS NOT NULL;

      -- Étiquettes personnelles posées sur des tâches d'équipe : copiées en étiquettes de l'équipe (même nom, même apparence).
      INSERT INTO labels(team_id,name,color,icon,pattern,created_at,fill,outline,pattern_color,text_color,emoji)
        SELECT t.team_id, l.name, l.color, l.icon, l.pattern, l.created_at, l.fill, l.outline, l.pattern_color, l.text_color, l.emoji
        FROM task_labels tl JOIN tasks t ON t.id = tl.task_id JOIN labels l ON l.id = tl.label_id
        WHERE t.team_id IS NOT NULL AND l.team_id IS NULL
        GROUP BY t.team_id, l.name COLLATE NOCASE;
      INSERT OR IGNORE INTO task_labels(task_id,label_id)
        SELECT tl.task_id, n.id FROM task_labels tl JOIN tasks t ON t.id = tl.task_id JOIN labels l ON l.id = tl.label_id
        JOIN labels n ON n.team_id = t.team_id AND n.name = l.name
        WHERE t.team_id IS NOT NULL AND l.team_id IS NULL;
      -- Plus d'étiquette d'un autre calendrier sur une tâche : équipe = étiquettes de l'équipe, personnelle = celles du propriétaire.
      DELETE FROM task_labels WHERE rowid IN (
        SELECT tl.rowid FROM task_labels tl JOIN tasks t ON t.id = tl.task_id JOIN labels l ON l.id = tl.label_id
        WHERE (t.team_id IS NOT NULL AND (l.team_id IS NULL OR l.team_id <> t.team_id))
           OR (t.team_id IS NULL AND (l.team_id IS NOT NULL OR l.owner_id <> t.owner_id)));

      CREATE TABLE team_members_new(
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('responsable','membre')),
        perms INTEGER NOT NULL DEFAULT 1 CHECK(perms BETWEEN 0 AND 127),
        added_at TEXT NOT NULL,
        PRIMARY KEY(team_id, user_id)
      );
      INSERT INTO team_members_new(team_id,user_id,role,perms,added_at)
        SELECT team_id, user_id, role, CASE role WHEN 'responsable' THEN 127 ELSE perms END, added_at FROM team_members;
      DROP TABLE team_members;
      ALTER TABLE team_members_new RENAME TO team_members;
      CREATE INDEX team_members_user ON team_members(user_id);
      UPDATE team_invitations SET perms = 127 WHERE role = 'responsable';

      -- Moment du dernier changement d'état d'une attribution (acceptée, en attente, autre date proposée…).
      ALTER TABLE tasks ADD COLUMN assign_state_at TEXT;
      UPDATE tasks SET assign_state_at = assigned_at WHERE assign_state IS NOT NULL;
      CREATE TRIGGER tasks_assign_state_at AFTER UPDATE OF assign_state, prop_date ON tasks
        WHEN NEW.assign_state IS NOT OLD.assign_state OR NEW.prop_date IS NOT OLD.prop_date
        BEGIN UPDATE tasks SET assign_state_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;`,
  },
  {
    // Photo de profil (stockée en base, servie par le serveur) et rang de couleur unique par personne :
    // le plus petit rang libre est donné à chaque nouveau compte (déclencheur), donc 35 personnes = 35 couleurs.
    id: 16,
    name: "photos-couleurs",
    sql: `
      ALTER TABLE users ADD COLUMN avatar BLOB;
      ALTER TABLE users ADD COLUMN avatar_type TEXT CHECK(avatar_type IN ('image/png','image/jpeg','image/webp'));
      ALTER TABLE users ADD COLUMN avatar_at TEXT;
      ALTER TABLE users ADD COLUMN color_index INTEGER;
      UPDATE users SET color_index = (SELECT count(*) FROM users u2 WHERE u2.id < users.id);
      CREATE UNIQUE INDEX users_color_index ON users(color_index);
      CREATE TRIGGER users_color_index AFTER INSERT ON users WHEN NEW.color_index IS NULL
        BEGIN
          UPDATE users SET color_index = (
            SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM users WHERE color_index = 0) THEN 0
              ELSE (SELECT min(c.color_index + 1) FROM users c WHERE c.color_index IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM users d WHERE d.color_index = c.color_index + 1)) END)
          WHERE id = NEW.id;
        END;`,
  },
  {
    // Archivage des tâches terminées. archive_from = début du délai d'archivage, posé par le serveur seulement :
    // passage à « fait » ou « annulée », ou restauration depuis les archives (le délai repart) ; NULL = tâche ouverte.
    // archived_at = instant d'archivage (balayage périodique, ou immédiat selon la préférence du propriétaire).
    id: 17,
    name: "archivage-taches",
    sql: `
      ALTER TABLE tasks ADD COLUMN archive_from TEXT;
      ALTER TABLE tasks ADD COLUMN archived_at TEXT;
      UPDATE tasks SET archive_from = CASE
          WHEN cancelled_at IS NOT NULL AND (status <> 'fait' OR done_at IS NULL OR cancelled_at > done_at) THEN cancelled_at
          ELSE coalesce(done_at, updated_at) END
        WHERE status = 'fait' OR cancelled_at IS NOT NULL;
      -- Balayage : seules les tâches terminées pas encore archivées (ensemble borné par le délai maximal).
      CREATE INDEX tasks_to_archive ON tasks(archive_from) WHERE archived_at IS NULL AND archive_from IS NOT NULL;
      -- Vue « Archives » paginée : calendrier personnel (auteur) ou d'équipe, la plus récente d'abord.
      CREATE INDEX tasks_archived_owner ON tasks(owner_id, archived_at, id) WHERE archived_at IS NOT NULL AND team_id IS NULL;
      CREATE INDEX tasks_archived_team ON tasks(team_id, archived_at, id) WHERE archived_at IS NOT NULL AND team_id IS NOT NULL;`,
  },
  {
    // Attribution à une ou plusieurs personnes : une ligne par personne attribuée, avec son propre état et sa propre
    // contre-proposition de date. Les colonnes d'attribution de tasks (migrations 13 à 15) restent (append-only) mais ne
    // sont plus ni lues ni écrites : leurs données sont reprises ici puis effacées ; leur index et leur déclencheur sont retirés.
    // Identifiant 18 : la 17 (préférences v2, archivage) a été développée en parallèle ; elles sont indépendantes.
    id: 18,
    name: "attribution-multiple",
    sql: `
      CREATE TABLE task_assignees(
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        state TEXT NOT NULL CHECK(state IN ('proposee','acceptee','en_attente')),
        state_at TEXT,
        prop_date TEXT,
        prop_start TEXT,
        prop_end TEXT,
        prop_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        assigned_at TEXT NOT NULL,
        PRIMARY KEY(task_id, user_id)
      ) WITHOUT ROWID;
      CREATE INDEX task_assignees_user ON task_assignees(user_id, state);
      -- « À décider » de la personne qui a attribué (contre-propositions reçues).
      CREATE INDEX task_assignees_by ON task_assignees(assigned_by) WHERE assigned_by IS NOT NULL;
      INSERT INTO task_assignees(task_id,user_id,assigned_by,state,state_at,prop_date,prop_start,prop_end,prop_by,assigned_at)
        SELECT id, assignee_id, assigned_by, assign_state, coalesce(assign_state_at, assigned_at, updated_at),
               prop_date, prop_start, prop_end, prop_by, coalesce(assigned_at, updated_at)
        FROM tasks WHERE assignee_id IS NOT NULL AND assign_state IS NOT NULL AND team_id IS NOT NULL;
      DROP TRIGGER IF EXISTS tasks_assign_state_at;
      DROP INDEX IF EXISTS tasks_assignee;
      UPDATE tasks SET assignee_id = NULL, assigned_by = NULL, assign_state = NULL, assigned_at = NULL, assign_state_at = NULL,
        prop_date = NULL, prop_start = NULL, prop_end = NULL, prop_by = NULL
        WHERE assignee_id IS NOT NULL OR assign_state IS NOT NULL OR prop_date IS NOT NULL OR assigned_by IS NOT NULL;
      -- Moment du dernier changement d'état (acceptée, en attente, autre date proposée…), posé par la base.
      CREATE TRIGGER task_assignees_state_at AFTER UPDATE OF state, prop_date ON task_assignees
        WHEN NEW.state IS NOT OLD.state OR NEW.prop_date IS NOT OLD.prop_date
        BEGIN UPDATE task_assignees SET state_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE task_id = NEW.task_id AND user_id = NEW.user_id; END;`,
  },
  {
    // Agenda et listes sur une période (GET /api/tasks?from&to) : une tâche y figure par son jour prévu OU son échéance.
    // Les jours prévus sont déjà indexés par calendrier (tasks_owner_due, tasks_team_due) ; les échéances le sont ici,
    // partiellement (seules les tâches qui en ont une), pour que chaque branche de la requête passe par un index.
    id: 19,
    name: "index-echeances",
    sql: `
      CREATE INDEX tasks_owner_deadline ON tasks(owner_id, deadline_date) WHERE deadline_date IS NOT NULL;
      CREATE INDEX tasks_team_deadline ON tasks(team_id, deadline_date) WHERE deadline_date IS NOT NULL;`,
  },
  {
    // Listes de contrôle : éléments ordonnés d'une tâche (position = rang dans la liste envoyée, 0 à 49), cochés par qui
    // peut modifier la tâche ou par une personne attribuée ; done_at et done_by posés par le serveur.
    // Notifications « droits » (rôle ou droits d'équipe, droits d'un partage de calendrier changés) : la contrainte CHECK
    // de notifications est élargie, donc la table est reconstruite (clés étrangères suspendues puis vérifiées) ; le type
    // « archivee » (tâche ouverte archivée à la main, personnes attribuées prévenues) arrive avec.
    // Membres présents avant la migration 15 avec tous les droits d'alors (63) : ils reçoivent aussi « Gérer les
    // étiquettes » (bit 64), arrivé avec les étiquettes d'équipe ; avant, chacun posait ses propres étiquettes. Sauf si
    // leurs droits ont été changés depuis (63 choisi exprès) ; chaque promotion est inscrite au journal.
    id: 20,
    name: "listes-de-controle-droits",
    fkOff: true,
    fkCheck: ["notifications", "task_checklist_items"],
    sql: `
      CREATE TABLE task_checklist_items(
        id INTEGER PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 49),
        text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 200),
        done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
        done_at TEXT,
        done_by INTEGER REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX task_checklist_items_task ON task_checklist_items(task_id, position);
      -- Suppression d'un compte (ON DELETE SET NULL) : retrouve ses coches sans balayer la table.
      CREATE INDEX task_checklist_items_done_by ON task_checklist_items(done_by) WHERE done_by IS NOT NULL;

      CREATE TABLE notifications_new(
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('invitation','partage','attribution','acceptee','date_acceptee','attente','refusee','proposition','replanifiee','droits','archivee')),
        actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      INSERT INTO notifications_new(id,user_id,kind,actor_id,task_id,team_id,detail,created_at,read_at)
        SELECT id,user_id,kind,actor_id,task_id,team_id,detail,created_at,read_at FROM notifications;
      DROP TABLE notifications;
      ALTER TABLE notifications_new RENAME TO notifications;
      CREATE INDEX notifications_user ON notifications(user_id, id);

      -- Reprise 63 → 127. Un 63 posé exprès APRÈS la migration 15 (droits changés : audit « equipe.droits », détail
      -- « équipe : identifiant (rôle, droits) ») n'est pas un 63 hérité : ce membre n'est pas promu. Équipe reconnue par
      -- son nom actuel ; nom absent de toutes les équipes actuelles (équipe renommée depuis) : exclu aussi, par prudence.
      CREATE TEMP TABLE mig20_promus AS
        SELECT m.team_id, m.user_id, t.name team, u.username
        FROM team_members m JOIN teams t ON t.id = m.team_id JOIN users u ON u.id = m.user_id
        WHERE m.role = 'membre' AND m.perms = 63
          AND m.added_at < (SELECT applied_at FROM schema_migrations WHERE id = 15)
          AND NOT EXISTS (
            SELECT 1 FROM audit a
            WHERE a.action = 'equipe.droits' AND a.at > (SELECT applied_at FROM schema_migrations WHERE id = 15)
              AND instr(a.detail, ' : ' || u.username || ' (') > 0
              AND (substr(a.detail, 1, instr(a.detail, ' : ' || u.username || ' (') - 1) = t.name
                OR substr(a.detail, 1, instr(a.detail, ' : ' || u.username || ' (') - 1) NOT IN (SELECT name FROM teams))
          );
      -- Une ligne d'audit par membre promu : action système (sans auteur), équipe et identifiant seulement.
      INSERT INTO audit(at, actor, action, ip, detail)
        SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, 'equipe.droits_reprise', NULL,
               substr(team || ' : ' || username || ' (membre, 127) : « Gérer les étiquettes » ajouté par la mise à jour', 1, 500)
        FROM mig20_promus ORDER BY team_id, user_id;
      UPDATE team_members SET perms = 127
        WHERE role = 'membre' AND perms = 63 AND EXISTS (SELECT 1 FROM mig20_promus p WHERE p.team_id = team_members.team_id AND p.user_id = team_members.user_id);
      DROP TABLE mig20_promus;`,
  },
  {
    // Tâches récurrentes (ADR-009) : une série (règle fermée validée par le serveur, tâche modèle) et des occurrences
    // matérialisées, de vraies tâches liées par series_id + series_date, générées sur un horizon glissant.
    // Colonnes temporelles (ADR-005) : start_date, until_date, generated_until, series_date = dates civiles ;
    // ended_at, created_at, updated_at = instants UTC.
    id: 21,
    name: "taches-recurrentes",
    sql: `
      CREATE TABLE task_series(
        id INTEGER PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
        rule TEXT NOT NULL CHECK(json_valid(rule) AND length(rule) <= 1000),        -- règle validée (schéma Recurrence)
        template TEXT NOT NULL CHECK(json_valid(template) AND length(template) <= 65536), -- tâche modèle, sans état
        start_date TEXT NOT NULL,                                                     -- première occurrence (date civile)
        until_date TEXT,                                                              -- dernière date possible ; NULL = jamais
        generated_until TEXT NOT NULL,                                                -- curseur : dates traitées jusqu'ici
        ended_at TEXT,                                                                -- arrêtée : plus aucune génération
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      -- Balayage : séries actives dont le curseur est en retard sur l'horizon.
      CREATE INDEX task_series_extend ON task_series(generated_until) WHERE ended_at IS NULL;
      -- Suppression d'un compte ou d'une équipe (ON DELETE CASCADE) sans balayer la table.
      CREATE INDEX task_series_owner ON task_series(owner_id);
      CREATE INDEX task_series_team ON task_series(team_id) WHERE team_id IS NOT NULL;
      ALTER TABLE tasks ADD COLUMN series_id INTEGER REFERENCES task_series(id) ON DELETE SET NULL;
      ALTER TABLE tasks ADD COLUMN series_date TEXT;
      -- Idempotence : une seule occurrence par série et par date de la règle (le balayage ne recrée jamais un doublon).
      CREATE UNIQUE INDEX tasks_series ON tasks(series_id, series_date) WHERE series_id IS NOT NULL;
      -- Occurrence supprimée seule : la date est retenue, la série ne la recrée pas.
      CREATE TABLE task_series_skips(
        series_id INTEGER NOT NULL REFERENCES task_series(id) ON DELETE CASCADE,
        series_date TEXT NOT NULL,
        PRIMARY KEY(series_id, series_date)
      ) WITHOUT ROWID;`,
  },
  {
    // Notifications d'une tâche (restauration, retrait d'une attribution, suppression en cascade) : lues par tâche, sans
    // parcourir toute la table.
    id: 22,
    name: "notifications-par-tache",
    sql: "CREATE INDEX IF NOT EXISTS notifications_task ON notifications(task_id);",
  },
  {
    // Nouveau droit d'équipe « Archiver, restaurer (tâches des autres) » (bit 128), séparé de « Supprimer, annuler » (bit 16)
    // (décision du 2026-11-30). Personne ne perd de droit : tout membre et toute invitation en attente qui ont le bit 16
    // reçoivent aussi le bit 128 (une ligne d'audit par membre). La contrainte CHECK de team_members (0..127) est élargie
    // à 0..255 : la table est reconstruite (clés étrangères suspendues puis vérifiées).
    // tasks.archived_by : personne dont l'action a archivé la tâche (bouton « Archiver », ou passage à « fait »/« annulée »
    // archivé aussitôt) ; elle peut toujours la restaurer tant qu'elle la voit. NULL : balayage périodique, ou tâche
    // archivée avant cette version.
    id: 23,
    name: "droit-archiver-auteur-archivage",
    fkOff: true,
    fkCheck: ["team_members"],
    sql: `
      CREATE TABLE team_members_new(
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('responsable','membre')),
        perms INTEGER NOT NULL DEFAULT 1 CHECK(perms BETWEEN 0 AND 255),
        added_at TEXT NOT NULL,
        PRIMARY KEY(team_id, user_id)
      );
      INSERT INTO team_members_new(team_id,user_id,role,perms,added_at)
        SELECT team_id, user_id, role, CASE WHEN (perms & 16) = 16 THEN perms | 128 ELSE perms END, added_at FROM team_members;
      INSERT INTO audit(at, actor, action, ip, detail)
        SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, 'equipe.droits_reprise', NULL,
               substr(t.name || ' : ' || u.username || ' (' || m.role || ', ' || (m.perms | 128) || ') : « Archiver, restaurer » ajouté par la mise à jour (avait « Supprimer »)', 1, 500)
        FROM team_members m JOIN teams t ON t.id = m.team_id JOIN users u ON u.id = m.user_id
        WHERE (m.perms & 16) = 16 ORDER BY m.team_id, m.user_id;
      DROP TABLE team_members;
      ALTER TABLE team_members_new RENAME TO team_members;
      CREATE INDEX team_members_user ON team_members(user_id);
      UPDATE team_invitations SET perms = perms | 128 WHERE (perms & 16) = 16;

      ALTER TABLE tasks ADD COLUMN archived_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
      -- Suppression d'un compte (ON DELETE SET NULL) : retrouve ses archivages sans balayer la table.
      CREATE INDEX tasks_archived_by ON tasks(archived_by) WHERE archived_by IS NOT NULL;`,
  },
  {
    // Double authentification facultative (TOTP, totp.ts) : secret actif, secret en cours d'activation (confirmé par un
    // premier code), dernier pas accepté (anti-rejeu) ; codes de secours à usage unique, stockés hachés.
    // Sessions : index pour la purge périodique des sessions expirées et le plafond par compte.
    // users.failed_logins / users.locked_until restent (migrations additives) mais ne servent plus : le verrouillage
    // global est remplacé par un ralentissement par couple (compte, source), en mémoire (login-throttle.ts).
    id: 24,
    name: "double-authentification-sessions",
    sql: `
      ALTER TABLE users ADD COLUMN totp_secret TEXT;
      ALTER TABLE users ADD COLUMN totp_pending TEXT;
      ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
      CREATE TABLE totp_recovery(
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        used_at TEXT,
        PRIMARY KEY(user_id, code_hash)
      ) WITHOUT ROWID;
      CREATE INDEX sessions_expires ON sessions(expires_at);`,
  },
  {
    // Plusieurs créneaux horaires le même jour pour une tâche (ADR-011). tasks.start_at / tasks.end_at restent
    // l'enveloppe (début du premier créneau, fin du dernier) : tri, rappels et « récemment terminées » inchangés.
    // Le détail n'est stocké qu'à partir de 2 créneaux ; une tâche à un seul créneau n'a aucune ligne ici.
    // start_at, end_at : instants UTC (ADR-005), calculés par le serveur avec le fuseau de l'installation.
    // position : rang du créneau (0 = le premier), dans l'ordre des heures.
    id: 25,
    name: "creneaux-multiples",
    sql: `
      CREATE TABLE task_slots(
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 7),
        start_at TEXT NOT NULL,                                -- instant
        end_at TEXT NOT NULL,                                  -- instant
        PRIMARY KEY(task_id, position)
      ) WITHOUT ROWID;`,
  },
  {
    // Filtres enregistrés de la liste des tâches, propres à chaque compte (task-filters.ts) : nom (60 caractères au plus),
    // critères JSON revalidés par le serveur à chaque lecture (schéma TaskFilterCriteria), un seul filtre « par défaut »
    // par compte (index unique partiel). Au plus 20 par compte (vérifié par le serveur). Le tri choisi est mémorisé dans
    // user_prefs (taskSort) : aucune colonne à ajouter. Pas d'index de tri sur tasks : la liste est relevée par calendrier
    // (index existants) puis triée en mémoire, bornée par les plafonds de volume.
    id: 26,
    name: "filtres-enregistres",
    sql: `
      CREATE TABLE task_filters(
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
        criteria TEXT NOT NULL CHECK(json_valid(criteria) AND length(criteria) <= 4000),
        is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1)),
        created_at TEXT NOT NULL,                              -- instant
        updated_at TEXT NOT NULL                               -- instant
      );
      CREATE INDEX task_filters_user ON task_filters(user_id);
      CREATE UNIQUE INDEX task_filters_default ON task_filters(user_id) WHERE is_default = 1;`,
  },
  {
    // tasks.started_at : date de prise en charge (passage à « en cours »), posée par le serveur, remise à NULL quand la
    // tâche revient « à faire » ; tri automatique de la colonne « En cours ». Tâches déjà en cours : leur dernière
    // modification (meilleure approximation connue).
    // task_filters.team_id : environnement du filtre (NULL = « Mes tâches », sinon l'équipe) ; il ne s'applique que là et
    // ne cite que les étiquettes de cet environnement. Reprise : l'ancien critère « équipe » s'il désigne une équipe
    // existante, sinon « Mes tâches » ; le critère est vidé (l'environnement le remplace) ; les étiquettes d'un autre
    // environnement (ou supprimées) sont retirées. Un filtre « par défaut » par environnement (index refait).
    id: 27,
    name: "prise-en-charge-environnement-filtres",
    sql: `
      ALTER TABLE tasks ADD COLUMN started_at TEXT;               -- instant
      UPDATE tasks SET started_at = updated_at WHERE status = 'en_cours';

      ALTER TABLE task_filters ADD COLUMN team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE;
      UPDATE task_filters SET team_id = json_extract(criteria, '$.teamId')
        WHERE json_type(criteria) = 'object' AND json_type(criteria, '$.teamId') = 'integer'
          AND EXISTS (SELECT 1 FROM teams WHERE id = json_extract(task_filters.criteria, '$.teamId'));
      UPDATE task_filters SET criteria = json_set(criteria, '$.teamId', json('null'))
        WHERE json_type(criteria) = 'object' AND json_type(criteria, '$.teamId') IS NOT NULL;
      UPDATE task_filters SET criteria = json_set(criteria, '$.hideLabels', json((SELECT json_group_array(j.value) FROM json_each(task_filters.criteria, '$.hideLabels') j
          WHERE EXISTS (SELECT 1 FROM labels l WHERE l.id = j.value
            AND ((task_filters.team_id IS NULL AND l.team_id IS NULL AND l.owner_id = task_filters.user_id) OR l.team_id = task_filters.team_id)))))
        WHERE json_type(criteria) = 'object' AND json_type(criteria, '$.hideLabels') = 'array';
      UPDATE task_filters SET criteria = json_set(criteria, '$.onlyLabels', json((SELECT json_group_array(j.value) FROM json_each(task_filters.criteria, '$.onlyLabels') j
          WHERE EXISTS (SELECT 1 FROM labels l WHERE l.id = j.value
            AND ((task_filters.team_id IS NULL AND l.team_id IS NULL AND l.owner_id = task_filters.user_id) OR l.team_id = task_filters.team_id)))))
        WHERE json_type(criteria) = 'object' AND json_type(criteria, '$.onlyLabels') = 'array';
      DROP INDEX task_filters_default;
      CREATE UNIQUE INDEX task_filters_default ON task_filters(user_id, ifnull(team_id, 0)) WHERE is_default = 1;
      CREATE INDEX task_filters_team ON task_filters(team_id) WHERE team_id IS NOT NULL;`,
  },
];

export type Migration = (typeof migrations)[number];

/** Base plus récente que l'application : retour arrière interdit (code de sortie 3, pas de redémarrage en boucle). */
export class DowngradeError extends Error {}
/** Base ou sauvegarde endommagée (PRAGMA quick_check) : aucune migration (code de sortie 3, intervention manuelle). */
export class IntegrityError extends Error {}

const KEEP_BACKUPS = 5;
const META = "last-migration.json";
const BACKUP_RE = /^pre-\d+-[\w.-]+\.db$/;

/** Résultat de PRAGMA quick_check : null si la base est saine, sinon la première anomalie (bornée). */
export function quickCheck(db: Db): string | null {
  try {
    const rows = db.prepare("PRAGMA quick_check").all() as Record<string, unknown>[];
    const first = rows.map((r) => String(Object.values(r)[0] ?? "")).find((v) => v !== "ok");
    return rows.length === 0 ? "aucun résultat" : first === undefined ? null : first.slice(0, 200);
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).slice(0, 200);
  }
}

const appliedIds = (db: Db) => new Set((db.prepare("SELECT id FROM schema_migrations").all() as { id: number }[]).map((r) => r.id));

function assertNotNewer(done: Set<number>, known: number) {
  const dbMax = Math.max(0, ...done);
  if (dbMax > known) throw new DowngradeError(`Base au schéma ${dbMax}, application au schéma ${known} : retour arrière interdit.`);
  return dbMax;
}

/** Violations de clés étrangères (toute la base), sous forme de clés comparables avant / après les migrations. */
const fkViolations = (db: Db) =>
  new Set((db.prepare("PRAGMA foreign_key_check").all() as { table: string; rowid: number | null; parent: string }[]).map((v) => `${v.table}|${v.rowid ?? ""}|${v.parent}`));

/**
 * Applique toutes les migrations en attente, d'un seul bloc : une seule transaction BEGIN IMMEDIATE pour tout le lot.
 * Un échec au milieu annule tout (ROLLBACK) : la base reste au schéma de départ, jamais dans un état intermédiaire que
 * ni la nouvelle version (redémarrages en boucle) ni l'ancienne (restauration refusée) ne sauraient reprendre.
 * `list` : pour les tests seulement (injection d'une migration en échec).
 */
export function migrate(db: Db, opts: { dataDir: string | null; appVersion: string; list?: readonly Migration[] }) {
  const list = opts.list ?? migrations;
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL, app_version TEXT NOT NULL)`);
  const known = list.at(-1)?.id ?? 0;
  // Première lecture (hors transaction) : décide de la sauvegarde et des clés étrangères ; relue dans la transaction.
  const done = appliedIds(db);
  const dbMax = assertNotNewer(done, known);
  const pending = list.filter((m) => !done.has(m.id));
  if (!pending.length) return { applied: [] as number[], backup: null as string | null };

  let backup: string | null = null;
  if (opts.dataDir && done.size > 0) {
    const bad = quickCheck(db);
    if (bad) throw new IntegrityError(`Base endommagée (PRAGMA quick_check : ${bad}) : migrations refusées, aucune modification. Restaurer une sauvegarde (docs/MISE-A-JOUR.md).`);
    backup = snapshot(db, opts.dataDir, opts.appVersion, dbMax, known);
  }

  // Reconstruction de table (fkOff) : clés étrangères suspendues pour TOUT le lot (sinon DROP TABLE supprimerait les
  // lignes liées) ; PRAGMA foreign_keys est sans effet dans une transaction, il est donc posé avant BEGIN.
  const fkOff = pending.some((m) => m.fkOff);
  const ins = db.prepare("INSERT INTO schema_migrations(id,name,applied_at,app_version) VALUES(?,?,?,?)");
  if (fkOff) db.exec("PRAGMA foreign_keys=OFF");
  try {
    const applied = tx(db, () => {
      // Relecture dans la transaction (verrou d'écriture pris) : c'est elle qui fait foi.
      const inTx = appliedIds(db);
      assertNotNewer(inTx, known);
      const todo = list.filter((m) => !inTx.has(m.id));
      if (!fkOff && todo.some((m) => m.fkOff)) throw new Error("Base modifiée pendant le démarrage des migrations : relancer le service.");
      const before = fkOff ? fkViolations(db) : null;
      for (const m of todo) {
        try {
          db.exec(m.sql);
        } catch (e) {
          throw new Error(`Migration ${m.id} (${m.name}) en échec : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`, { cause: e });
        }
        // Ligne insérée aussitôt, dans l'ordre : une migration suivante peut la lire (la 20 lit applied_at de la 15).
        ins.run(m.id, m.name, now(), opts.appVersion);
      }
      if (before) {
        // Tables reconstruites : aucune incohérence admise. Ailleurs : aucune NOUVELLE incohérence (une ancienne ne
        // bloque pas le démarrage).
        for (const t of new Set(todo.flatMap((m) => m.fkCheck ?? []))) {
          if (db.prepare(`PRAGMA foreign_key_check(${t})`).all().length) throw new Error(`Migrations : clés étrangères incohérentes (${t})`);
        }
        const fresh = [...fkViolations(db)].filter((k) => !before.has(k));
        if (fresh.length) throw new Error(`Migrations : clés étrangères incohérentes (${[...new Set(fresh.map((k) => k.split("|")[0]))].join(", ").slice(0, 200)})`);
      }
      return todo.map((m) => m.id);
    });
    return { applied, backup };
  } finally {
    if (fkOff) db.exec("PRAGMA foreign_keys=ON");
  }
}

type Meta = { appVersion: string; fromSchema: number; toSchema: number; backup: string; at: string; fingerprint?: string };

/** last-migration.json lu sans jamais faire échouer le démarrage : null s'il est absent, illisible ou mal formé. */
export function readMeta(dir: string): Meta | null {
  const file = join(dir, META);
  try {
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > 4096) return null;
    const m = JSON.parse(readFileSync(file, "utf8")) as Partial<Meta>;
    const name = typeof m.backup === "string" ? basename(m.backup) : "";
    if (typeof m.appVersion !== "string" || !Number.isSafeInteger(m.fromSchema) || !Number.isSafeInteger(m.toSchema) || !BACKUP_RE.test(name)) return null;
    return m as Meta;
  } catch {
    return null;
  }
}

/**
 * Empreinte du contenu de la base : SHA-256 de PRAGMA schema_version et de toutes les lignes de toutes les tables
 * (ordre des noms de table). Toute écriture applicative la change ; une base identique donne la même empreinte.
 * Coût : une lecture complète, faite seulement quand des migrations sont en attente.
 */
export function dbFingerprint(db: Db): string {
  const h = createHash("sha256");
  h.update(`schema_version:${String((db.prepare("PRAGMA schema_version").get() as { schema_version: number }).schema_version)}\n`);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
  for (const t of tables) {
    h.update(`\0table:${t}\n`);
    for (const row of db.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).iterate() as Iterable<Record<string, unknown>>) {
      for (const v of Object.values(row)) {
        if (v instanceof Uint8Array) {
          h.update(`b${v.length}:`);
          h.update(v);
        } else h.update(v === null ? "n" : `${typeof v}:${String(v).length}:${String(v)}`);
        h.update("\u001f");
      }
      h.update("\u001e");
    }
  }
  return h.digest("hex");
}

/** Plus haute migration enregistrée dans un fichier de base (ouvert en lecture seule) ; null si illisible. */
function backupSchema(b: DatabaseSync): number | null {
  try {
    const row = b.prepare("SELECT max(id) AS m FROM schema_migrations").get() as { m: number | null } | undefined;
    return typeof row?.m === "number" ? row.m : null;
  } catch {
    return null;
  }
}

/**
 * Contrôle d'un fichier de sauvegarde, ouvert en lecture seule : quick_check, et, si `schema` est donné, plus haute
 * migration enregistrée == `schema` (schéma de départ attendu). null si tout va bien, sinon l'anomalie.
 */
export function checkBackupFile(file: string, schema?: number): string | null {
  let b: DatabaseSync | null = null;
  try {
    b = new DatabaseSync(file, { readOnly: true });
    const bad = quickCheck(b);
    if (bad) return bad;
    if (schema !== undefined) {
      const got = backupSchema(b);
      if (got !== schema) return `schéma ${got ?? "inconnu"} au lieu de ${schema}`;
    }
    return null;
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).slice(0, 200);
  } finally {
    b?.close();
  }
}

/** Âge maximal d'une sauvegarde réutilisable (redémarrages en boucle rapprochés de systemd). */
const REUSE_MAX_MS = 10 * 60_000;

/**
 * Sauvegarde d'avant migration (VACUUM INTO) et last-migration.json, lu par restore.ts lors d'un retour arrière.
 * Redémarrages en boucle de la même version (migration en échec, transaction annulée) : la sauvegarde déjà faite est
 * réutilisée, sans nouvelle copie, SEULEMENT si tout concorde : même version, même schéma de départ, fichier présent,
 * prise il y a moins de 10 minutes (horodatage du NOM pre-<ms>-…, jamais réécrit), empreinte du contenu de la base
 * identique à celle notée lors de la copie, et schéma de la sauvegarde == schéma de départ. Sinon (par exemple la base
 * a reçu des écritures entre deux essais), nouvelle copie : restaurer une sauvegarde périmée perdrait ces écritures.
 * L'élagage ne supprime jamais le fichier désigné par last-migration.json.
 */
function snapshot(db: Db, dataDir: string, appVersion: string, from: number, to: number): string {
  const dir = join(dataDir, "backups");
  // Privé à l'application : seule elle restaure la base (restore.ts), aucun autre compte ne lit les sauvegardes.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const fingerprint = dbFingerprint(db);
  const prev = readMeta(dir);
  const prevName = prev ? basename(prev.backup) : "";
  const prevFile = prev ? join(dir, prevName) : null;
  const takenAt = Number(/^pre-(\d+)-/.exec(prevName)?.[1] ?? Number.NaN);
  const age = Date.now() - takenAt;
  const reusable =
    !!prev && !!prevFile && prev.appVersion === appVersion && prev.fromSchema === from && prev.fingerprint === fingerprint &&
    Number.isFinite(age) && age >= 0 && age < REUSE_MAX_MS &&
    !!lstatSync(prevFile, { throwIfNoEntry: false })?.isFile() && checkBackupFile(prevFile, from) === null;
  let file: string;
  if (reusable && prevFile) {
    file = prevFile;
  } else {
    file = join(dir, `pre-${Date.now()}-${appVersion.replace(/[^\w.-]/g, "_")}.db`);
    db.prepare("VACUUM INTO ?").run(file);
    const bad = checkBackupFile(file, from);
    if (bad) {
      rmSync(file, { force: true });
      throw new IntegrityError(`Sauvegarde d'avant migration illisible ou non conforme (${bad}) : migrations refusées, aucune modification.`);
    }
  }
  // Lu au démarrage suivant par restore.ts si l'updater demande un retour arrière de cette version. Le champ
  // fingerprint est ignoré par les restore.ts antérieurs (seuls appVersion, toSchema et backup y sont lus).
  const meta = join(dir, META);
  writeFileSync(meta, JSON.stringify({ appVersion, fromSchema: from, toSchema: to, backup: file, at: now(), fingerprint }), { mode: 0o600 });
  chmodSync(meta, 0o600);
  const keep = basename(file);
  const olds = readdirSync(dir).filter((f) => f.startsWith("pre-") && f.endsWith(".db") && f !== keep).sort();
  for (const f of olds.slice(0, Math.max(0, olds.length - (KEEP_BACKUPS - 1)))) rmSync(join(dir, f));
  return file;
}
