# D. UI modules, workflow validator, UI Kit, merge checks (research notes)

Gathered 2026-10-29 from developer.atlassian.com (server-rendered pages) and from the npm typings of
`@forge/react@12.4.0`, `@forge/bridge@7.2.1`, and `@atlaskit/forge-react-types@2.13.0`. The tarballs
were unpacked and read only. Nothing was executed.
YAML blocks marked "verbatim" are copied from the docs. Anything else is labelled as built from the property tables.

---------------------------------------------------------------------------------------------------

## 1. `jira:workflowValidator` (Preview)

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/
- https://developer.atlassian.com/cloud/jira/platform/jira-expressions/
- https://developer.atlassian.com/cloud/jira/platform/jira-expressions-type-reference/
- https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/ (sections "Get available workflow capabilities" and "Bulk update workflows")
- https://support.atlassian.com/jira-service-management-cloud/docs/what-are-the-different-workflow-rule-types/

### Key constraints
- Status is Preview: stable, but it may get shorter deprecation windows.
- The validator runs before the transition. On failure the issue stays in its current status, post functions don't run, and the error message is shown.
- Exactly one of `function` (lambda) or `expression` (Jira expression) is allowed.
- **Expression validators** pass only when the expression evaluates to boolean `true`. Each of these counts as a FAIL:
  - an evaluation error;
  - a non-boolean result (this also fires the `avi:jira:failed:expression` event);
  - the app being uninstalled.

  So they **fail closed**.
- **The expression can return a string.** That string replaces the manifest `errorMessage`, which makes the message dynamic.
- **`errorMessage`** is `string` | `i18n object` | `{ expression: string }`. The expression form returns the message dynamically "based on the current transition or configuration". If omitted, Jira shows a default message. The table says this applies to the "Jira expression validator".
- **Function validators** get `{ issue: { key }, configuration, transition: { from: { id }, to: { id }, modifiedFields } }`.
  - They return `{ result: boolean, errorMessage?: string }`.
  - `modifiedFields` is present only if the app has the `read:jira-work` scope. Its shape matches REST v3 Get issue. User fields contain only `accountId`, and empty array fields come through as `null`.
- **`projectTypes`** is `['company-managed']` by default. Use `['company-managed', 'team-managed']` to support both.
- **Config UI (`create`, `edit`, `view`) is OPTIONAL**, and it is **Custom UI only** ("Adding validator configuration with UI Kit is currently not supported").
  - Saving config needs `workflowRules.onConfigure(fn)` from `@forge/jira-bridge`, where `fn` returns stringified JSON.
  - The saved config reaches expressions as `config` and functions as `configuration`. In the config UI it is at `view.getContext()` → `extension.validatorConfig`.
  - A config containing an `expression` key overrides the manifest expression.
- **For lambda validators, create and edit only work in the new workflow editor.** In the new editor, saved config is capped at **32KB**.
- **New-editor context:**
  - `extension.isNewEditor === true`
  - `extension.workflowId` and `extension.scopedProjectId` (team-managed only)
  - `extension.transitionContext`, which has `{id, from:{id,name,statusCategory,description}, to:{...}}`
- **`configurationDescription: { expression }`** gives a dynamic summary in the editor. If it returns null or empty, the static `description` is used.
- **The properties table lists `resolver` as Required: Yes**, but none of the doc's manifest examples include one. Confirm with `forge lint`.
- Failure events need the `manage:jira-configuration` scope. The same scope appears in the config-UI example.

### Manifest (verbatim: expression form)
```yaml
modules:
  jira:workflowValidator:
    - key: my-forge-workflow-validator
      name: Work item is assigned validator
      description: This validator allows the transition where the work item has an assignee.
      expression: issue.assignee != null
      errorMessage: "The transition failed because no one is assigned to the task. Assign the task to a user and try again."
```

### Manifest (verbatim: expression + config UI + both project types)
```yaml
modules:
  jira:workflowValidator:
    - key: my-forge-workflow-validator
      name: Work item summary contains text validator
      description: This validator allows the transition where the summary of an work item contains the text defined on the workflow validator configuration page.
      expression: "issue.summary.includes(config['key']) == true"
      projectTypes: ['company-managed', 'team-managed']
      configurationDescription:
        expression: "'The issue summary must contain \"' + config['key'] + '\".'"
      edit:
        resource: edit-resource
      create:
        resource: create-resource
      view:
        resource: view-resource
resources:
  - key: create-resource
    path: static/create/build
  - key: edit-resource
    path: static/edit/build
  - key: view-resource
    path: static/view/build
permissions:
  scopes:
    - manage:jira-configuration
```

### Manifest (verbatim: function form)
The docs indent `function:` under `modules:` like this:
```yaml
modules:
  jira:workflowValidator:
    - key: my-forge-workflow-validator
      name: Project is PRO validator
      description: This validator will allow the transition only if the project is PRO.
      function: validate
  function:
    - key: validate
      handler: status.validate
```
```js
export const validate = args => {
  const issueKey = args.issue.key;
  return { result: issueKey.startsWith('PRO'), errorMessage: 'Only PRO project can use this flow' };
}
```

### Properties table (exact names)
- `key` (req)
- `name` (req, string|i18n)
- `description` (req, string|i18n)
- `function` | `expression` (one of)
- `errorMessage` (opt)
- `projectTypes` (opt)
- `configurationDescription` (opt)
- `create` / `edit` / `view` (opt, `{ resource }`)
- `resolver` (`{ function }` | `{ endpoint }`; the table says req)

### Expression context variables (validator)
- `user`
- `issue`: includes transition-screen edits.
- `originalIssue`: the issue before screen edits. Not available on the initial (create) transition.
- `project`
- `transition`: `id` (Number), `name`, `from` (IssueStatus), `to` (IssueStatus), `hasScreen` (Boolean).
- `workflow`
- `config`: JSON saved by the config UI.
- JSM transitions only: `customerRequest`, `serviceDesk`.
- The general expressions doc adds `app`. It is "Always available for expressions used in app modules".
  - `app.properties` = Forge app properties set with `PUT /rest/forge/1/app/properties/{propertyKey}`. This works only via `asApp()` and only from Forge.
  - Use it for site-wide settings without a config UI.

### Reading an issue entity property in an expression (exact syntax)
- `issue.properties['tripwire']`: computed member access. Use this form when the key has dots or dashes.
- `issue.properties.tripwire`: static member access.
- `issue.properties.get('tripwire')`: the `get()` method. `issue.properties.keys()` lists all keys.
- For null safety use `issue.properties?.['tripwire']?.someField`. For a default use `issue.properties['tripwire'] ?? {}`. Avoid `||` because 0 and `[]` are falsy.
- Entity properties also exist on project, issue type, comment, user, board, sprint, and app.
- Each property read is one "expensive operation". The limit is **10 per evaluation** and 50,000 steps.
- Dates: `new Date()`, `new Date(isoString)`, `.plusDays(n)` and similar, `new CalendarDate('yyyy-MM-dd')`.
- Example built from the documented syntax, not verbatim:
  `issue.properties['tripwire']?.blocked != true || "Blocked by Tripwire: " + issue.properties['tripwire'].reason`
  It returns `true` or a string, and the string becomes the error message.

### Adding it to a transition (admin UI)
- In the new workflow editor, validators are called **"Validate details"**. Conditions are "Restrict transition" and post functions are "Perform actions".
- Steps for company-managed projects: Project settings → Work types → pick the type → Edit workflow → select the transition → add a rule (Validate details) → choose the app's validator by its `name` → configure → save/publish.
- Atlassian's support pages give no exact click path for app rules. Don't promise exact button labels.
- Team-managed projects get the validator only if `projectTypes` includes `'team-managed'`.

### Programmatic add (REST)
- `POST /rest/api/3/workflows/update` (Bulk update workflows).
  - Classic scope `manage:jira-configuration`; granular scope `write:workflow:jira`.
  - Permission: Administer Jira for global workflows, or Administer projects for project-scoped ones.
  - The doc says "Connect apps cannot access this REST resource" but says nothing about Forge apps. Untested.
- Request shape:
  - `workflows[]` has required fields `id`, `statuses`, `transitions`, `version`.
  - `transitions[].validators[]` is `WorkflowRuleConfiguration = { id?: string, ruleKey: string (req), parameters: { [k]: string } }`.
  - Before updating, read the current version with `POST /rest/api/3/workflows` (bulk get). There is also `POST /rest/api/3/workflows/update/validation`.
- Forge rule format, verbatim from the capabilities section:
```
{
   "ruleKey": "forge:expression-validator",
   "parameters": {
     "key": "ari:cloud:ecosystem::extension/{appId}/{environmentId}/static/{moduleKey}",
     "config": "{"searchString":"workflow validator"}",
     "id": "a865ddf6-bb3f-4a7b-9540-c2f8b3f9f6c2",
     "disabled": "false",
     "tag": ""
   }
 }
```
- Other Forge rule keys: condition `forge:expression-condition`, post function `forge:workflow-post-function`.
  - All parameter values are **strings**: `config` is stringified JSON and `disabled` is `"false"`.
- `GET /rest/api/3/workflows/capabilities` (by workflowId, or projectId+issueTypeId) lists the available Forge rules (`AvailableWorkflowForgeRule`: `id` ARI, `name`, `description`, `ruleKey`, `ruleType` = Condition|Validator|Function|Screen). Use it to find the exact ARI instead of building it by hand.
- No doc says which ruleKey a *lambda* (function-based) Forge validator uses. The capabilities endpoint would show it.

### Gotchas
- Errors and non-boolean results fail closed and block the transition, so guard every property access with `?.` / `??`.
- `config` is undefined when no config UI was used. `config['key']` on undefined is an error, which blocks the transition.
- The validator sees screen edits in `issue`. Entity properties are read at evaluation time and are not changed by the screen.
- The UI Kit config UI is not supported. Either use Custom UI for create/edit/view or skip config entirely and use `app.properties` (or project properties) instead.
- Only company-managed by default. Add `projectTypes`.
- Lambda validators cost a function invocation on every transition and can't see unsaved screen values except through `modifiedFields`.
- Each transition holds a limited number of rules. Support docs mention a limit of 10 per transition (unverified).

---------------------------------------------------------------------------------------------------

## 2. Jira UI modules

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-admin-page/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-activity/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-glance/

### Common to all
- For UI Kit you need `resource` (the key of a `resources` entry) and `render: native`.
- `resolver: { function: <fn-key> }` or `{ endpoint }` is optional.
- `displayConditions` is optional.
- Context comes from `useProductContext()` (UI Kit) or `view.getContext()`. Module-specific data is under `context.extension`.

### `jira:issuePanel` (verbatim)
```yaml
modules:
  jira:issuePanel:
    - key: hello-world-issue-panel
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
      icon: https://developer.atlassian.com/platform/forge/images/icons/issue-panel-icon.svg
```
- Required: `key`, `title`, and `icon` (the table says Yes). The table also says that with no icon, a generic app icon is shown. Include one to be safe.
  - `icon` can be a relative path inside a declared resource or an absolute URL.
- Optional:
  - `viewportSize`: `small|medium|large|xlarge`. Only valid with `resource`. Omit it for auto-resize.
  - `allowMultiple` (default false, max 5)
  - `displayConditions`
  - `unlicensedAccess`
- Users click a button to add the panel. **Only users with edit permission see the button.** Works in the new issue view only.
- Extension data: `issue.id`, `issue.key`, `issue.type`, `issue.typeId`, `project.id`, `project.key`, `project.type`, `isNewToIssue`, `location`.
- Frontend event: `events.on("JIRA_ISSUE_CHANGED", cb)` from `@forge/bridge`. It fires for updated or commented and can arrive a few seconds late.

### `jira:issueActivity` (verbatim)
```yaml
modules:
  jira:issueActivity:
    - key: hello-world-issue-activity
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
```
- Adds a tab item to the issue's Activity panel. Props: `title` (req), `viewportSize`, `displayConditions`.

### `jira:issueContext` (compact badge; replaces issueGlance) (verbatim)
```yaml
modules:
  jira:issueContext:
    - key: hello-world-issue-context
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
      description: A hello world issue context.
      label: Hello World!
```
- A collapsible panel in the right column under the fields. Required: `title` and `label`.
- `icon`: an absolute URL.
- **`status`** is `{ type: 'badge'|'lozenge'|'icon', value: { label: string, url?: string, type?: 'default'|'inprogress'|'moved'|'new'|'removed'|'success' } }`.
  - It shows to the right of the label. A badge label is a number as a string, for example `'3'`.
- **`dynamicProperties: { function: <fn-key> }`**: Jira calls the handler on first expand and again on collapse. It must return `{ status: {...} }`.
  - Payload: `{ cloudId, extension: { type, issue:{id,type,key,typeId}, project:{id,type,key} } }`.
  - Dynamic icon URLs need egress permission. `resource:<key>;<path>` and `data:image` URIs are allowed by default.
- `description` appears in the example but not in the properties table.

### `jira:issueGlance`: deprecated
Replaced by `jira:issueContext`. The deprecation was announced for Oct 6, 2023. Same props, plus `status` and `dynamicProperties`. Don't use it.

### `jira:adminPage` (verbatim excerpt)
```yaml
modules:
  jira:adminPage:
    - key: admin-page-example-hello-world-admin-page
      resource: main-admin-page
      title: Admin page example
      render: native
      resolver:
        function: resolver
    - key: admin-page-example-hello-world-configure-page
      resource: main-configure-page
      title: Configure page example
      render: native
      resolver:
        function: resolver
      useAsConfig: true
  function:
    - key: resolver
      handler: index.handler
resources:
  - key: main-admin-page
    path: src/frontend/main-admin-page.jsx
  - key: main-configure-page
    path: src/frontend/main-configure-page.jsx
```
- **URLs:**
  - Main page: `/jira/settings/apps/{appId}/{envId}`
  - Configure page: `/jira/settings/apps/configure/{appId}/{envId}`
  - Get started page: `/jira/settings/apps/get-started/{appId}/{envId}`
- **Validation rules:**
  - At most one entry without `useAsConfig`/`useAsGetStarted`.
  - At most one entry with either flag.
  - Entries with a flag can't have `pages` or `sections`. Flagged pages are hidden from the sidebar.
- **Optional props:**
  - `icon`
  - `layout`: UI Kit `native|basic`, default `native`.
  - `pages` or `sections` (not both). Subpages are **Custom UI only**.
  - `displayConditions`

### `jira:globalPage` (verbatim)
```yaml
modules:
  jira:globalPage:
    - key: hello-world-global-page
      resource: main
      resolver:
        function: resolver
      render: native
      title: Hello World!
```
- URL `/jira/apps/{appId}/{envId}`. **Only one `jira:globalPage` per app.** A second one fails the deploy.
- Optional: `layout` (`native|basic` for UI Kit), `pages`/`sections` with `{title, route, icon?, displayConditions?}`, `displayConditions`.
- Subpage routing: the sidebar only changes the URL. Use `view.createHistory()`.

### Gotchas
- Issue view modules work in the new issue view only. The issuePanel button is hidden from users without edit permission. For a read-only badge visible to everyone, `issueContext` is better.
- For several issue-view modules, Atlassian recommends one `jira:issueViewBackgroundScript` to avoid repeated fetching.
- Admin-page subpages don't work with UI Kit.

---------------------------------------------------------------------------------------------------

## 3. Confluence UI modules

Docs:
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-content-byline-item/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-content-action/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-page-banner/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-global-page/
- https://developer.atlassian.com/platform/forge/manifest-reference/modules/confluence-space-page/

### `confluence:contentBylineItem`
The doc has no full manifest example. Verbatim snippet from the content-property section:
```yaml
confluence:contentBylineItem:
  - key: byline-app
    resource: main
    render: native
    title: Byline App
    contentPropertyKey: byline-properties-unique-key
```
- **Required:** `key`, `title`.
- **Optional:**
  - `icon`
  - `tooltip` (string|i18n)
  - `description`
  - `viewportSize`: `small|medium|large|xlarge|max|fullscreen|resizable` or `{width,height}`
  - `viewportContainer`: `popup` (default) | `modal`
  - `displayConditions`
  - `dynamicProperties: { function }`
  - `contentPropertyKey`
  - `keyboardShortcut`
  - `unlicensedAccess`
- **`dynamicProperties` = dynamic title/icon/tooltip from a function.**
  - Called on first render and again after the dialog closes.
  - Handler args: `(payload, context)`.
    - `payload = { cloudId, localId, extension: { type, content: { id, type: 'page'|'blogpost'|'space' }, space: { id, key } } }`
    - `context = { principal: { accountId }, installContext }`
  - Return `{ title?, icon?, tooltip? }`. Missing keys keep the last value or the manifest value.
- **`contentPropertyKey`** (Forge CLI 12.6.1+): the byline reads `title`/`icon`/`tooltip` from that content property *instead of* calling dynamicProperties.
  - Update it with `useContentProperty(key)` (`@forge/react` 11.4.0+) or with `updateBylineProperties` (`@forge/confluence-bridge` 3.1.0+).
  - Make the key unique (UUID-like). Duplicate keys on a page stop the updates.
- Extension context: `content.id`, `content.type` ("page"|"blogpost"), `content.subtype`, `space.id`, `space.key`, `location`.
- **No content version in the context.** To get it, fetch the page via REST. That is an inference, not stated in the docs.

### `confluence:contentAction`
No YAML example in the doc. Built from the table:
```yaml
modules:
  confluence:contentAction:
    - key: tripwire-content-action       # illustrative key
      resource: main
      render: native
      resolver:
        function: resolver
      title: Tripwire                     # required
```
- Adds an item to the page/blog "•••" menu and renders a modal.
- Optional: `viewportSize`, `displayConditions`, `keyboardShortcut`, `unlicensedAccess`.
- Context: `content.id`, `content.subtype`, `space.id`, `space.key`, `location`. The table doesn't list `content.type`.

### `confluence:pageBanner` (verbatim)
```yaml
modules:
  confluence:pageBanner:
    - key: hello-world-page-banner
      resource: main
      render: native
```
- Props: `key`, `resource` (req), `render` (req for UI Kit), `resolver`, `displayConditions`, `unlicensedAccess`. It has **no title**.
- Supported on pages, live docs, and spaces. Not supported on whiteboards, databases, smart links, or embedded pages.
- Context: `content.id`, `content.type`, `content.subtype`, `space.id`, `space.key`, `location`.
- Guidelines:
  - Show at most one banner at a time.
  - Banners must be dismissible via `view.close()` from `@forge/bridge`. `view.open()` re-opens.
  - No upselling.
- The doc's example uses `Box` + `xcss({ backgroundColor: 'color.background.accent.yellow.subtle', padding: 'space.150' })` with `Inline spread="space-between" alignBlock="center"`.

### `confluence:globalPage` / `confluence:spacePage`
No YAML examples in the docs. Built from the tables:
```yaml
modules:
  confluence:globalPage:
    - key: tripwire-global            # illustrative
      resource: main
      render: native
      resolver:
        function: resolver
      title: Tripwire                 # required
      route: tripwire                 # required, ^[0-9a-z-]+$, distinct per module
  confluence:spacePage:
    - key: tripwire-space             # illustrative
      resource: main
      render: native
      resolver:
        function: resolver
      title: Tripwire                 # required
      route: tripwire-space           # required, ^[0-9a-z-]+$
```
- **globalPage:**
  - URL `/apps/:appId/:forgeEnvId/:route`, shown under Apps in the main nav.
  - Context: `type`, `location`.
- **spacePage:**
  - URL `/spaces/:spaceKey/apps/:appId/:forgeEnvId/:route`, shown in the space nav.
  - Context: `space.id`, `space.key`, `location`.
- Optional on both: `icon`, `keyboardShortcut`, `displayConditions`, `unlicensedAccess`.

### Gotchas
- Byline dynamicProperties run a function on every page view, which costs invocations. `contentPropertyKey` avoids that.
- Icons returned dynamically need egress permission.
- In Custom UI iframes plain `<a href>` links aren't clickable; use `router.navigate`. UI Kit `Link` is fine.
- `route` must be distinct per global or space page module.

---------------------------------------------------------------------------------------------------

## 4. UI Kit (`@forge/react` 12.4.0, current major 12)

Docs:
- https://developer.atlassian.com/platform/forge/ui-kit/overview/
- https://developer.atlassian.com/platform/forge/ui-kit/components/
- per-component pages under `.../ui-kit/components/<name>/` (section-message, button, lozenge, dynamic-table, form, modal, date-picker, tag, tooltip, spinner, badge, empty-state, stack, inline)
- https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-form/
- https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-product-context/
- https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/invoke/
- https://developer.atlassian.com/platform/forge/manifest-reference/resources/
- https://developer.atlassian.com/platform/forge/manifest-reference/packaging/
- https://developer.atlassian.com/platform/forge/cli-reference/deploy/ , `/build/` , `/lint/`

### Package facts (from typings)
- `@forge/react@12.4.0` depends on: `react ^18.2.0`, `@forge/bridge ^7.2.1`, `@atlaskit/forge-react-types ^2.12.0` (prop types live there), `react-hook-form 7.65.0`.
- Subpath exports: `@forge/react/jira`, `@forge/react/global`, `@forge/react/router`.
- **Default export** `ForgeReconciler` has `render(element)` and `addConfig(element)`.
- **Hooks exported:** `useProductContext`, `useConfig`, `useTheme`, `usePermissions`, `useContentProperty`, `useSpaceProperty`, `useIssueProperty`, `useTranslation`, `I18nProvider`, `useForm`, `useObjectStore`, and `xcss(style)`.
- **Components exported:**
  - Layout: `Box`, `Stack`, `Inline`, `Bleed`, `Pressable`
  - Typography: `Text`, `Heading`, `Code`, `CodeBlock`, `Link`
  - Status: `Lozenge`, `Badge`, `Tag`, `TagGroup`, `SectionMessage`, `SectionMessageAction`, `Spinner`, `ProgressBar`, `ProgressTracker`, `EmptyState`, `Tooltip`
  - Buttons: `Button`, `ButtonGroup`, `LinkButton`, `LoadingButton`
  - Data: `DynamicTable`, `List`, `ListItem`, `Pagination`, `Tabs`, `TabList`, `Tab`, `TabPanel`, `Breadcrumbs`, `BreadcrumbsItem`
  - Overlays: `Modal`, `ModalTransition`, `ModalHeader`, `ModalTitle`, `ModalBody`, `ModalFooter`, `Popup`, `InlineEdit`
  - Forms: `Form`, `FormHeader`, `FormSection`, `FormFooter`, `Label`, `RequiredAsterisk`, `HelperMessage`, `ErrorMessage`, `ValidMessage`, `Textfield`, `TextArea`, `Select`, `Checkbox`, `CheckboxGroup`, `Radio`, `RadioGroup`, `Toggle`, `Range`, `DatePicker`, `TimePicker`, `Calendar`, `UserPicker`, `FilePicker`
  - People and media: `User`, `UserGroup`, `Image`, `Icon`, `AtlassianIcon`, `Tile`, `AtlassianTile`, `FileCard`, `Frame`, `AdfRenderer`, `Comment`, `CommentEditor`, `ChromelessEditor`
  - Charts: `BarChart`, `StackBarChart`, `HorizontalBarChart`, `HorizontalStackBarChart`, `LineChart`, `DonutChart`, `PieChart`
  - Deprecated UI Kit 1 markup: `Strong`, `Em`, `Strike`
- **No `Heading` `level` prop.** Use `size` (`xxlarge|xlarge|large|medium|small|xsmall|xxsmall`) and `as` (`h1`..`h6`|`div`|`span`).

### Key props (exact)
- **Lozenge:** `appearance`, `children`, `isBold` (deprecated), `maxWidth`, `testId`.
  - Docs: `neutral|success|warning|danger|information|discovery` plus accent colors. Legacy values: `default|removed|inprogress|moved|new`.
  - Typings union: `'default'|'inprogress'|'moved'|'new'|'removed'|'success'|'warning'|'danger'|'information'|'neutral'|'discovery'|'accent-red'|'accent-orange'|'accent-yellow'|'accent-lime'|'accent-green'|'accent-teal'|'accent-blue'|'accent-purple'|'accent-magenta'|'accent-gray'`.
- **Badge:** `appearance`, `children` (number), `max` (default 99, or `false`).
  - Typings: `'added'|'default'|'important'|'primary'|'primaryInverted'|'removed'|'warning'|'discovery'|'danger'|'neutral'|'success'|'information'|'inverse'`.
  - The docs also list `*Bold` variants that the 2.13 typings lack. Use the intersection: `neutral|success|warning|danger|information|discovery|inverse`.
- **SectionMessage:** `appearance: "information"|"warning"|"error"|"success"|"discovery"`, `title`, `actions` (SectionMessageAction or an array of them), `children`.
  - `SectionMessageAction`: `children` (string), `onClick`, `href`.
- **Button:** `appearance`, `children`, `onClick`, `isDisabled`, `isSelected`, `type` (`"submit"` inside a Form), `iconBefore` / `iconAfter` (glyph string), `spacing`, `shouldFitContainer`, `autoFocus`.
  - Docs: `'default'|'danger'|'primary'|'subtle'|'warning'`.
  - Typings `ButtonAppearance` also allows `'link'|'subtle-link'`, which the docs list for LoadingButton only.
  - `LinkButton` takes `href` and `target`. `LoadingButton` takes `isLoading`.
  - `ButtonGroup`: `children`, `label`, `appearance`.
- **DynamicTable** props:
  - `head?: { cells: HeadCell[] }`, where a HeadCell is `{ key?, content?, colSpan?, isSortable?, width? (percentage), shouldTruncate? }`.
  - `rows?: { key?: string, cells: { key?: string|number, content?: ReactNode|string, colSpan? }[], isHighlighted? }[]`.
  - Also: `caption`, `emptyView`, `isLoading`, `rowsPerPage` (turns on pagination), `defaultPage`, `page`, `onSetPage`, `defaultSortKey`, `defaultSortOrder: 'ASC'|'DESC'`, `sortKey`, `sortOrder`, `isFixedSize`, `isRankable`, `onRankStart`, `onRankEnd`, `highlightedRowIndex`, `label`, `loadingSpinnerSize`, `paginationi18n`.
  - Cell `key` must be unique per column. It is used for sorting.
- **Form:** `onSubmit: () => Promise<void|boolean>|void` and `children`. **Always use it with `useForm`:**
```tsx
const { handleSubmit, register, getFieldId, formState: { errors } } = useForm();
<Form onSubmit={handleSubmit(save)}>
  <FormHeader title="..." />
  <FormSection>
    <Label labelFor={getFieldId("reason")}>Reason<RequiredAsterisk /></Label>
    <Textfield {...register("reason", { required: true })} />
    {errors.reason && <ErrorMessage>Required</ErrorMessage>}
  </FormSection>
  <FormFooter><Button appearance="primary" type="submit">Save</Button></FormFooter>
</Form>
```
  - `useForm(props?)` accepts only `{ defaultValues }`. It returns `register`, `handleSubmit`, `getFieldId`, `getValues`, `trigger`, `clearErrors`, and `formState` (`errors`, `isSubmitting`, `isValid`, `isSubmitted`, `isSubmitSuccessful`, `submitCount`, `dirtyFields`, `touchedFields`).
  - `register(name, { required, maxLength, minLength, max, min, pattern, validate, disabled })` sets `onChange`, `onBlur`, `id`, `isInvalid`, and `isDisabled`. To add your own onChange, destructure `onChange` and call it yourself.
  - **Field ids are random. Use `getFieldId()` for `Label labelFor`.**
  - **Read `formState` before render.** It is a Proxy, so state you don't read during render won't update.
- **Textfield / TextArea** also take `onChange`, `onBlur`, `onFocus`, `value`, `defaultValue`, `placeholder`, `isRequired`, `isInvalid`, `isDisabled`, `name`, and `id`.
  - Textfield adds `type`, `width`, `elemBeforeInput`, `elemAfterInput`.
  - TextArea adds `minimumRows`, `maxHeight`, `resize`.
- **Select:** `options`, `value`, `defaultValue`, `onChange`, `isMulti`, `isClearable`, `isSearchable`, `isLoading`, `placeholder`, `name`, `id`, `inputId`, `isRequired`, `isInvalid`, `isDisabled`, `spacing`, `appearance`. Options are typed as `{ label, value }`.
- **DatePicker:**
  - `value` / `defaultValue` are ISO date strings.
  - `onChange: (value: string) => void` passes an ISO string or `""`, not an event.
  - Other props: `minDate`, `maxDate`, `disabled` (an array of ISO dates), `dateFormat` (display only), `placeholder`, `locale`, `weekStartDay`, `isDisabled`, `isInvalid`, `id`, `name`, `appearance` (`default|subtle|none`), `spacing`, `shouldShowCalendarButton`.
  - `isRequired` only works in macro config.
- **Modal:**
  - `onClose`
  - `width`: `small|medium|large|x-large|fullscreen|resizable|string|number`
  - `height`
  - `title`: renders a default header with a close button
  - `label`, `shouldScrollInViewport`, `autoFocus`
  - Parts: `ModalHeader`, `ModalTitle` (`appearance: 'warning'|'danger'`, `isMultiline`), `ModalBody` (`hasInlinePadding` in typings), `ModalFooter`.
  - Pattern: `<ModalTransition>{isOpen && <Modal onClose={close}>...</Modal>}</ModalTransition>`.
- **Tag:**
  - `text` (req), `href`, `appearance: "default"|"rounded"`
  - `color`: standard, green, lime, blue, red, purple, magenta, grey, teal, orange, yellow, and the `*Light` variants
  - `isRemovable`, `elemBefore`
- **Tooltip:** `content` (string, req), `children` (req), `position`, `truncate`, `delay`.
- **Spinner:** `size` (`xsmall|small|medium|large|xlarge|number`), `label`, `appearance` (`inherit|invert`), `delay`.
- **EmptyState:** `header` (req), `description`, `primaryAction`, `secondaryAction`, `tertiaryAction`, `headingLevel`, `width` (`narrow|wide`), `isLoading`.
- **Stack / Inline:**
  - `space`: `space.0` … `space.1000` tokens
  - `alignBlock`, `alignInline`, `spread: "space-between"`, `grow: "hug"|"fill"`
  - Inline only: `shouldWrap`, `separator`, `rowSpace`
- **Box:** `xcss` (created via `xcss({...})` using design tokens such as `color.background.*` and `space.*`), plus `padding*`, `backgroundColor`, `as`, and similar.
- **Text:** `size`, `weight`, `color`, `align`, `maxLines`, `as` (includes `'strike'`).
- **Link:** `href` (req), `openNewTab?`, `children`.
- **User:** `accountId` (req), `hideDisplayName?`.
- **Icon:** `glyph` (req), `label` (req), `color`, `size` (`small|medium|large`).
- **Code:** `children` only (inline code).

### Entry point, context, resolvers
```tsx
import React from 'react';
import ForgeReconciler, { Text, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';
const App = () => { const ctx = useProductContext(); /* ctx?.extension.issue.key */ return <Text>…</Text>; };
ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
```
- `useProductContext()` returns `FullContext | undefined`. It is undefined while loading.
  - FullContext fields: `accountId?`, `cloudId?`, `extension`, `environmentId`, `environmentType`, `localId`, `locale`, `moduleKey`, `siteUrl`, `timezone`, `license?`, `theme?`, `permissions?`.
- Backend: `import Resolver from '@forge/resolver'; const resolver = new Resolver(); resolver.define('key', async (req) => {...}); export const handler = resolver.getDefinitions();`
  - `req.payload` is the payload and `req.context` the context.
  - Manifest: `function: - key: resolver  handler: index.handler`, and the module sets `resolver: { function: resolver }`.
- **Frontend call options:**
  - `invoke(functionKey, payload?)` from `@forge/bridge`.
  - Type-safe option: `makeInvoke<Defs>()`, where `Defs` is shared, for example `type Defs = { getText: (example: string) => { text: string } }`.
- **Typings gotcha (bridge 7.2.1):** `invoke<T>()` returns `Promise<InvokeResponse<T>>`, which is `T | { body: T; metadata? }`. Narrow or cast, or use `makeInvoke`.
- Product REST from the UI: `requestJira(path, init)`, `requestConfluence`, `requestBitbucket` from `@forge/bridge`. These run as the user.
- `useIssueProperty(key, init)` returns `[value, set(value, retryCount?), delete]`. It works directly in Jira issue modules.

### Build: does UI Kit need a bundler?
- **No separate bundler is needed by default.** For UI Kit, a resource `path` points at the **source file**, e.g. `path: src/frontend/index.tsx`. "The Forge platform bundles and hosts your source files."
- Packaging doc: "By default, Forge packages your application code before uploading by compiling TypeScript and bundling the application dependencies using Webpack."
- `forge deploy` and `forge build` run pre-deploy checks (`forge lint`) and report compilation errors. `--no-verify` skips them, and `--inspect` saves the bundle for inspection.
  - `forge build` uploads to the platform. It is not a local-only build.
- Opt-out: `bundler: manual@2026` (Preview) on a resource or under `app.package`. You then build it yourself, and the CLI does no type or error checking.
- `entry:` on a resource gives multiple named entry points, referenced as `resource: <key>/<entry>`. The maximum is 50, and the resource `key` is limited to 23 characters.
- **Local verification without deploying:**
  - `tsc --noEmit` against a tsconfig with `"jsx": "react-jsx"` (or `react`) that covers `src/**`
  - plus `forge lint` (manifest and source checks; `--fix` available)
  - The docs describe no local UI render or test runner.
  - Whether `forge lint` needs a login was not verified.
- UI Kit dependencies at the app root are `react@18` and `@forge/react`. `@forge/resolver` is needed for the backend.
- UI Kit renders no React DOM, so custom HTML, portals, and refs don't work. Resources can include images only (no CSS or HTML).

### Gotchas
- `useProductContext()` is undefined on first render. Guard it.
- `DatePicker.onChange` receives a string, but `Textfield.onChange` receives an event (`e.target.value`).
- Doc and typing values differ for Badge, Button, and Lozenge appearances. Stick to values present in both lists.
- `Form.onSubmit` must be wrapped with `handleSubmit(fn)`. Submit buttons need `type="submit"`.
- Workflow validator config UIs can't be UI Kit.
- Keep the Modal inside `ModalTransition` and render it conditionally.
- Pin `@forge/react` 12.x and `react` 18. Version 11.0.0 changed macro-config context (`useConfig`).

---------------------------------------------------------------------------------------------------

## 5. `bitbucket:mergeCheck` (brief)

Doc: https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-merge-check/

### Manifest (verbatim)
```yaml
modules:
  bitbucket:mergeCheck:
    - key: my-bitbucket-custom-merge-check
      function: check-function-impl
      name: My first custom merge check
      description: This is my first check
      triggers:
        - on-code-pushed
  function:
    - key: check-function-impl
      handler: index.myCheckFunction
```

### Key constraints
- Props: `key` (req), `function` or `endpoint` (one req), `name` (req), `description` (opt), `triggers` (req, at least 1).
- **Triggers:**
  - `on-code-pushed` (pre-merge)
  - `on-reviewer-status-changed` (pre-merge): fires on approve or changes-requested, but not when reviewers are added or removed
  - `on-merge`: runs while merging, and merge is aborted if a Required check fails
- Scope: `read:pullrequest:bitbucket`.
- **Payload:** `{ workspace: { uuid }, repository: { uuid }, pullrequest: { id }, trigger: { type }, mergeProperties? }`.
  - `mergeProperties` is `{ commitMessage, commitMessageTruncated, mergeStrategy, closeSourceBranch }` and is only sent for on-merge.
- **Response:** `{ success: boolean, message?: string }`. A thrown exception counts as a failed check.
- **Admin setup:**
  - A workspace admin must first enable "Custom merge checks" in workspace settings.
  - The check is then enabled at the repo, project, or workspace level, with a branch pattern and a Required / Not required setting.
  - Each configured level runs the check independently.

### Gotchas
- Results are informational unless the check is set to Required.
- To retry an `on-merge` failure, start a new merge attempt. Users can rerun failed checks.
- The payload has only IDs. Fetch PR details yourself with `requestBitbucket` / `api.asApp()`.
