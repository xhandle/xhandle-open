# Extend Continuous Assurance across the engineering workflow

Extend the existing repository monitor so a verified architecture update starts an ordered workflow for the same project, repository and branch:

1. Publish the scoped Code-Based Architecture update.
2. Refresh selected Hazard Analysis scenarios and reuse compatible STPA results.
3. Refresh Software Requirements using the current architecture and the saved hazard results. Transfer safety requirements directly and reuse validated derivation work when its evidence still matches.
4. Refresh System Requirements from the saved software requirements. Keep unaffected requirements and parent relationships stable.
5. Refresh linked Design Management documents using the current saved engineering sources. Reuse unaffected work and keep accepted document revisions available. Source requirements remain the authority for imported specifications.

Persist workflow progress so an interrupted stage can be retried against the same published inputs. Pause dependent stages on incomplete results or conflicts and skip downstream work when the architecture evidence has not changed.

After a successful end-to-end run, enable scheduled monitoring and automatic updates for that source using the selected stages and scenarios. Keep the existing monitor controls available and monitor enrolled GitHub repositories while the app is open, including when the user is in another workspace.

Test with synthetic sources. Verify ordering, checkpoint recovery, unchanged evidence, requirements and document preservation, and automatic enrollment. Reload the development preview without running an analysis in the user's projects.
