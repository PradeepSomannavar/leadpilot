# Searchable and paginated tags

Entrada: curated vocabulary, tags in use and organization rules add_tag and remove_tag. Output: paged management and suggestions in Inbox editors. Port: Settings → Inbox Tags and Label Editor. Reading uses session and security invoker; does not receive organization from the client. Existing transactional operations and audit remain.

Search is literal, includes names beyond the 500th position and shows the actual total. Read errors appear in both editors. The old function remains for consumers that pass no parameters. Merging accepts the exact existing name of a destination outside the current page, validated by the database.

Reading does not create demand or trigger messages. Editing vocabulary preserves the continuity of the rules and exposes the effects. Failure shows error and allows correction; paging/search prevents silent disappearance. Source map: etiquetas-paginadas.architecture.json.
