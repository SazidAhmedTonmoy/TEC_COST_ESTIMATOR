# TEC Flow User Guide

**Electrical Estimating & Tender Management Platform** · **From Opportunity to Award**

Version 4.0.10 · Estimator and Tenders

For strip lights, linear extrusions and track lights, a reference such as LED1-7.39m sets the run length in the assembly name and the quantity on the PER METRE component. For strip lights and linear extrusions, the generated name shows the length per piece and the takeoff count, for example **Recessed DALI Linear Extrusion + TPS- 2.50 m × 9 pcs**. This label does not change how the assembly is priced.

Use ▲ to expand a category or item and ▼ to collapse it. The floating triangle applies to all categories.

Edit the main estimate quantity with Breakdown active or inactive. In Breakdown → Allocation, Remaining equals main quantity minus the quantity assigned to areas. Select **Non-zero remaining only** to see shortages and over-allocations.

Open **? Help** inside the website to search these instructions.

## Pseudo Admin access

In **Administration → Manage Users**, choose **Add user** or **Edit user** and select **Pseudo Admin**. Choose an optional primary team and any additional teams, then save. The directory displays **P. Admin**. Pseudo Admins can manage projects across teams, review estimates and manage tenders. Full Admins control Manage Users and App Settings. A role change takes effect on the next sign-in.

## Takeoff to estimate

1. Open **Takeoff** from the sidebar. Each new estimate has a linked takeoff, including estimates created from Opportunities. For an older estimate or a standalone takeoff, choose **New takeoff**, select the estimate or enter a name, then choose **Create takeoff**. If you opened an estimate from Opportunities, its existing takeoff is marked **Current estimate**. You can link a standalone takeoff later with **Link to estimate**.
2. Open the card and choose **Upload workbooks**. Select up to four .xlsx files at a time. Each card uses the workbook name. TEC Flow reads device counts, total metres and from/to cable schedules, and counts repeated detail rows once. The directory shows takeoff, workbook and source-item totals. **Items in estimates** counts source rows already linked to an estimate line, including grouped rows.
3. Open a workbook or choose **Review all items**. All matching rows appear on one page. Click a status to filter the list. Click **Edit description** beside the item to change its displayed wording. **Clear** empties the description and **Use workbook text** restores the imported wording. Click **Save description** to apply your choice. Keyword matching continues to use the original workbook.
   - Under **Quantity**, choose **Edit quantity and unit**. Enter the total and unit, or the length per run and number of runs, then click **Save measurement**. A blank field uses its workbook value. You can also edit generated rows and rows marked **Source changed**. A compatible correction updates that row’s contribution to the existing estimate line. If the unit or measurement needs review, the takeoff displays the reason. Rows removed from a replacement workbook stay marked **Source changed**.
4. For an unmapped item, choose **Choose mapping**. Enter the workbook words to match, select a catalog search result, and choose how to use the quantity. For example, a DGPO rule can combine 2 and 3 outlets into one estimate item with quantity 5. **Preview matches** checks pending rows in the current takeoff and shows example quantities or reasons for review. **Save mapping** applies the rule to pending rows across takeoffs. **Advanced settings** contains holds, unit checks and takeoff review notes. When several rules match, **Choose mapping** lists the catalog targets and quantity methods. Select a rule and choose **Apply to this item**.
   - Open **Keyword mappings** and search by CAT number, description or workbook name. Each catalog item appears once on the left. Its workbook names appear on the right.
   - Choose **Add name** to add another name. If several rules exist, choose the settings to use. Use **Edit** or **Delete** beside one name to change just that name. Deleting the last name in a rule removes that rule. Use **Rule settings** for changes that apply to all names in the rule.
   - A green ✓ beside a name in search and Catalog means the item has a saved takeoff mapping. The tick disappears when the last mapping for that item is removed.
5. Tick individual ready items, use the header checkbox, or choose **Select ready items** for the entire filtered list. Choose **Generate estimate**. Cable routes and distribution-board references go in estimate **Remarks**. Other new items and allowances start with blank Remarks. The takeoff retains the workbook, sheet, row and mapping guidance. Grouped outlets share an estimate line, submain routes remain separate, and feed and DALI allowances start at zero. Changing workbook or status clears the selection.
6. Choose **Replace workbook** on the workbook card or inside the workbook, select the revised Excel file and confirm. Its filename may change. Matching items keep their mapping. For an item already in the estimate, a change from 10 to 14 adds 4 to its existing quantity, including when multiple rows share that line. The result shows how many estimate items were updated. New rows can be reviewed and generated. Removed items and conflicting quantities are marked **Source changed** for review. **Delete workbook** removes the source file and keeps generated estimate items.
7. Use **← Workbooks** to return to the takeoff and **← Takeoffs** to return to the directory. To remove a takeoff you can edit, choose **Delete** on its card or **Delete takeoff** inside it, then confirm its name. The linked estimate retains its generated items and manually entered remarks. Shared keyword rules remain available for other takeoffs.

## Getting started

### Build your first estimate

![Estimate item search showing 12 downlights](assets/guide-catalog-search.png)

1. **Find the fitting.** From the Estimate page, enter “12 x downlight” in Search by item title and select Find. Check the Qty field shows 12, then review a matching fitting and its components.
2. **Add the quantity.** Add the reviewed fitting to this estimate. Give it the drawing reference D1 and check that the estimate line shows twelve fittings.
3. **Allocate by floor.** In Breakdown, choose Active and add Ground floor and Level 1. Choose Multiple areas for D1. Enter eight on Ground floor and four on Level 1.
4. **Review and export.** Return to the estimate and check D1 still totals twelve. Review the included price, save a revision and choose Export Excel. Check that the workbook includes both floor allocations.

### Follow up your first quotation

![Search for the project in Project Chase-up](assets/guide-tender-search.png)

1. **Find the submission.** In Tenders, open Project Chase-up. Search for the project, then open the row for the builder you actually quoted. A project can have several builder submissions.
2. **Record the conversation.** After speaking to the builder, add a chase-up entry with the contact, date and what they said. Save and check the newest history entry.
3. **Schedule the next call.** Schedule a follow-up for the agreed date and time. Select the 14-day repeat option only if a fortnightly call was agreed. Open Calendar and select the date to check the entry.
4. **Update the outcome.** When the builder confirms they won the main contract, record their outcome as Awarded. Keep TEC status Open while the electrical subcontract is undecided. Find the project in Open-Awarded.

### Sign in and choose a homepage

1. Sign in using your assigned account. If prompted, change the temporary password first.
2. Choose Estimator or Tenders from the workspace switcher. Both use the same account.
3. Open My Profile to choose your own preferred homepage; Auto follows your role/team default.

**Tip:** Your administrator manages accounts, team access and permissions.

### Find your way around

1. Use the sidebar to open the features in your current workspace.
2. Use the Estimator / Tenders switcher to change workspace without signing out.
3. Use search in the relevant register to find a project by name, builder or reference.
4. Open Help and search for the task you want to complete. Select a topic to see its steps.

**Tip:** Opening a project should not force you to recreate a search or filter.

### My Profile, photo and security

1. Select your name or photo in the sidebar and edit your name, contact details and job title.
2. Select Change Photo to upload a picture, or Use initials to display your initials. Save profile applies your choice.
3. Enter the current password when changing your username or password, then save.

**Tip:** A password change signs out other sessions.

## Estimator workspace

### Estimator Home and Project Board

1. Use Home for project status, assigned activity, deadlines and the Project Board.
2. **Recent** shows submission deadlines from 14 days before today through 15 days after today, using Sydney dates. Choosing a month switches to **Selected month** and shows the whole calendar month. Clear the month to return to **Recent**.
3. Search all accessible projects with the top search box, regardless of selected month or status.
4. Open an estimate from its project card. Use Details & actions for additional project operations.
5. Administrators can review team activity by week or month.

**Tip:** Closed estimates are not counted as submitted/completed estimates.

### Create and set up an estimate

1. Select New Project. Enter the project name, builders, team and submission deadline.
2. Open the project, then set labour rate, working hours/day, crew size and mark-ups.
3. Use Manage Project to update its brief, team assignments and workflow.
4. Select Opportunities to open the linked Tender opportunity. If several are linked, choose one from the list. The button is disabled when there are no links.

**Tip:** Changes to costing settings affect project calculations; check totals before exporting.

### Project progress and deadlines

1. Use the Progress dropdown above the project name.
2. Choose Not started, In progress, In review, Submitted or Closed as appropriate.
3. In review requires a review deadline. Submitted represents an estimate that has been submitted.

**Tip:** Closed may mean discarded work; it is not automatically a completed estimate.

### Add catalog items to an estimate

1. Search the reusable Catalog from the Estimate page.
2. Inspect the item, specification, materials and labour build-up before adding it.
3. Use Add to estimate, set the project quantity and adjust any project-only reference or price.

**Tip:** Changes to a project snapshot do not automatically change the master Catalog.

### Edit estimate items and components

1. Expand the relevant category to show its estimate items.
2. Edit quantity, reference, item description, remarks and project-only supply price as needed.
3. Use Edit item to inspect component quantities, material prices and labour hours.
4. Drag the dotted handle to reorder items or categories; use Expand All / Shrink All.

**Tip:** Fixed-quantity components do not scale with the parent quantity.

### Yellow and red item highlights

1. Click the highlight marker beside an item once for yellow, twice for red, then again to clear.
2. Highlights are stored with the estimate and can be viewed by other authorized users.
3. Read-only viewers can see markers but cannot change them.

**Tip:** Highlight colours do not affect the estimated price.

### Materials, labour and quoted total

1. In **Rates and mark-ups**, enter the material mark-up, labour rate, labour-hour mark-up, final mark-up and **D&C Factor**. Enter 3 for 3%. D&C applies after final mark-up. A $100 direct cost with 10% final mark-up and 3% D&C gives $113.30 before GST.
2. Review material totals, labour hours, labour cost and included quoted total.
3. Optional categories are excluded from the included quoted total.
4. Use the crew plan for approximate person-days and working-days calculations.

**Tip:** The application estimates costs; verify supplier quotes and project-specific assumptions.

### Activate and use Breakdown

1. Open Breakdown from an estimate and choose Active. It stays active until an editor switches it off.
2. Add Area / Floor / Space names and choose Allocation or Structured View.
3. Find items with Breakdown search by name, reference, remarks, category or area.
4. Changes autosave. Use Undo / Redo if a distribution is incorrect.

**Tip:** When inactive, Breakdown sections are omitted from Excel and public share views.

### Allocate quantities to areas

1. Select Single area for an item assigned entirely to one area.
2. Select Multiple areas to divide quantity between several spaces; enter quantities or distribute equally.
3. Use a common-to-all-areas option only for items intended as a shared allowance.
4. Check Remaining and the unallocated-only filter before finishing.

**Tip:** The breakdown divides the existing estimate quantity; it must not increase project totals.

### Work on a saved revision alongside the main estimate

1. Open Revisions in an estimate and save a snapshot at an appropriate milestone.
2. Use View to inspect a saved snapshot without changing the live estimate.
3. Select **Open as estimate** to start a separate editable estimate from the saved version. Make changes in the new tab and use the original tab for the main estimate.
4. Choose **Open as estimate** on that revision again to continue your edits. **View** and **Compare** still use the snapshot you originally saved.
5. Restore a revision only when you intend to replace the working state.

**Tip:** Check the revision date, label and totals before restoring.

### Notes, contributors and activity

1. Use Add Note to record assumptions, clarifications and decisions.
2. Use Manage Project to inspect the project journey, permissions and history.
3. Read activity and revisions before changing an estimate another colleague is editing.

**Tip:** Edits and notes are attributed to the signed-in account.

### Export Excel and share an estimate

1. Review included and optional totals, references, remarks and active Breakdown allocations.
2. Choose **Export Excel**. **Estimate Summary** opens with the included estimate, material cost, labour cost and hours. Optional pricing appears separately when the estimate contains optional items.
3. Read **Quoted value by category** to see each category name beside its quoted price on the bar chart. **Direct cost by type** shows supply materials, installation materials and labour before final mark-up and D&C. Supply includes fitting allowances and supply-only items. Installation materials covers the remaining material cost. Labour includes hourly and fixed-price work. When there are more than eight priced categories, the chart groups the balance after the largest seven. The table lists every category.
4. Open **Category Breakdown** for every category and its optional pricing. Select a category to highlight its range on the shared **Estimate Detail** sheet. The exact top-of-window scroll position depends on Excel; no macros or extra detail sheets are used. Use **Category breakdown** above the column headings to return to the list. Excel stores the displayed results for read-only viewing. Edit blue rates on the summary or quantities and unit prices in detail to recalculate the workbook. When Breakdown is active and areas have been recorded, the area summary and alternative comparisons also appear on **Estimate Summary**. Edit allocated quantities on **Area Allocations**. Notes in Estimate Detail are single-line; select the cell to read the full text in the formula bar.
5. Choose **Export project JSON** to transfer costing settings, including D&C, to another estimate. Edits made in Excel stay in that workbook.
6. Use Share to generate a read-only project view according to its sharing settings.

**Lighting supply alternatives (v3.9).** In Lighting, General Lighting, External Lighting or Emergency & Exit Lighting, use the branching-arrow button on an item to add an alternative beside the original supply cost per unit. Use × to remove an option from that item. Each option number compares the same set of items. A blank keeps the original price and zero means free supply. The comparison carries the estimate quantity, mark-ups, installation and labour through to the quote. Included and optional costs are shown separately. An Excel export with alternatives includes an editable Lighting Alternatives sheet limited to the four lighting categories. The Estimate Summary still compares the entire project, with non-lighting costs unchanged. The read-only share shows the same comparison.

**Tip:** Sharing or exporting does not give the recipient permission to edit the project.

## Catalog, Light Price and imports

### Dedicated Components

1. Open **Catalog Explorer → Dedicated Components** to see price, labour per unit and the linked item count.
2. Select **New component** and type in **Description**. Search by words, part number or size. Choose the correct combination of size, unit, base price and labour, using the mouse or the arrow keys and Enter. Distinct catalog rates appear separately. You can still type a new material manually.
3. Each suggestion shows its size, unit, rates and usage. Selecting a catalog material fills the description, size, unit, base price and labour. Enter a unique short name and check the rates together before saving. Matching rows link on save. Choosing an existing dedicated component opens it for editing and avoids a duplicate. Return to the draft to choose another material.
4. Use **Hours** for time per unit or **Fixed price** for AUD per unit. The initial labour default is the most common allowance on eligible linked rows, including zero. Check the default against the installation conditions.
5. Base price changes always apply to matching linked rows. To replace existing labour allowances too, select the labour checkbox before saving. Leave it clear to keep different allowances on existing jobs in the catalog. Supply-only items always exclude labour. Saved estimates and revisions keep their original rates.
6. In **Edit catalog item**, type in an editable **Detail** description or choose a **Dedicated Component**. A shared selection links the row and fills its rates. Adjust quantity, factors, notes or local labour as needed. **Manual price** disconnects the row. **Auto-match** checks for an exact compatible match on catalog save.
7. The search text, category and sort order stay in place after saving. Open the next match to continue reviewing items.

**Review imported rates**. Starter prices marked **From catalog** use the most common positive rate among compatible matches during upgrade. A tie favours the latest entry. A material without a positive rate shows **Needs price** until you set a price or a priced match supplies one. Check these prices against current supplier rates. A manually entered zero remains zero.

**Matching** uses material identity, size and compatible units. The 1 mm 2C and 2.5 mm 2C&E cables are priced per metre. The 188 mm cable ties and 6.5 × 75 mm anchors are priced per piece. Check ambiguous sizes and incompatible units manually. Installation-only items keep zero material costs. Workbook imports retain original source totals and use the linked rate in the catalog.

### Catalog Explorer

1. Search Catalog by item name or CAT number, such as CAT-000860 or 860. Use the category filter to narrow the results.
2. The **Catalog ID** beside the category and unit identifies the selected item. Editing keeps its ID. Saving a new version assigns a new ID. The details panel also shows component material prices, hours and installation type.
3. Choose Edit catalog item to update the reusable record or save a new version. Use the item search in Build Estimate to add an item to a project.
4. Use Source history to trace imported sheets and workbook occurrences.

**Tip:** Catalog prices may be historical; confirm current supplier pricing.

### Light Price library

1. Open Light Price and search by drawing symbol, light type, name, supplier, catalogue number, project or nickname. Searching D1 distinguishes it from D10.
2. Matching fittings at the same unit price appear once. Open a card and use Source quote to switch between matching quotes. Check each quote’s components, date and unit price before using it.
3. Select Edit details / photo to change the light type or drawing symbols. Enter one or more symbols separated by commas, such as LT12, D1, D2. Click Add symbol, then Save light details. Click a symbol to edit it or × to remove it.
4. Use automatic type and Use detected symbols restore the suggested labels. Saved labels apply to matching fittings across projects. Prices and quantities belong to the individual quote.
5. Show non-lighting items includes entries such as GPOs or standalone freight. Original import / audit information keeps the source wording and totals.

**Tip:** Quoted supplier prices are generally AUD excluding GST.

### Import an estimating workbook

1. Open Import and select the workbook upload/preview tools.
2. Check the detected sheet structure and warnings before committing an import.
3. Review the import summary and source history afterward.

**Tip:** Avoid importing a live database file as a workbook.

### Import supplier lighting prices

1. Open Import → Add supplier prices.
2. Check the quotation, review detected fittings and component pricing, then import selected records.
3. Inspect changed or duplicate quotes before approving an update.

**Tip:** Scanned PDF quotations may need a text-readable copy or OCR before extraction.

## Tender workspace

### Tender dashboard and pipeline

1. Use Dashboard for total projects, live submission pipeline, builder outcomes, pricing feedback and follow-ups.
2. Open Project Chase-up for detailed filters and the complete submission register.
3. Select a chart segment to view related submissions.

**Tip:** TEC Won and Builder Awarded are different outcomes.

### Create and edit a tender

1. Select New tender, complete project, builder, deadline, region and quotation details.
2. Save the submission and open it to add chase-up history or modify outcomes.
3. Use editing menus rather than Delete for routine corrections.

**Tip:** Keep tender status, builder result and pricing feedback distinct.

### Multi-select filters, search and saved context

1. Open the Filters panel in Project Chase-up, Projects or Builders.
2. Tick multiple options in Region, TEC status, Team, Builder outcome and other fields.
3. Values within one field use OR; different fields combine using AND.
4. Clear a field or use Clear filters to start over.

**Tip:** Filters should stay in place when opening a tender and returning to the register.

### Shared builder contacts (v3.8.3)

1. In a new or existing **Opportunity**, add each builder. Under that builder, optionally select **Add contact person**. You can leave contacts blank and add them later through **Edit opportunity**.
2. Use **Use a saved contact**, or type an existing person's full name, email or phone number and leave the field to fill matching details. If more than one person matches, choose the correct person from the saved-contact list.
3. Add multiple people, phone numbers and email addresses as needed. Save the Opportunity or Tender to keep your changes. Each project supports up to 20 people per builder, with up to 12 phone numbers and 12 emails per person.
4. **New/Edit Tender**, **Tender/Chase-up**, and **Open-Awarded** reuse the same builder directory. Contacts on a quotation also stay in sync with its explicitly linked Opportunity. An unrelated project keeps its own selected people.
5. Edit a saved person's details in any of these areas to update that person wherever used. Removing a person from a project's selection keeps them in the builder's available contact list.
6. In **Builders**, click a builder or its contact count to see **All builder contacts**. Use **Add contact** or **Edit** to maintain a person without opening a project.
7. Select **Download all contacts** at the top of **Builders** to export an Excel file with Builder, Contact person, Phone numbers and Email addresses. This download includes the whole contact directory, regardless of the current filters.
8. To delete a shared person, open **Builders → the builder → All builder contacts → Delete**. All administrators and members assigned to that builder's Opportunities or Estimator projects can delete contacts, including individual assignees. Confirm the deletion to remove the person from the directory and all Opportunity, Tender/Chase-up and Open-Awarded selections. Removing a person from just one project remains a separate action.

Existing Tender and Open-Awarded contacts become available automatically after the update. Save and reload if another user changes a contact while you are editing it.

### Open–Awarded builder project follow-up (v3.8)

1. Open **Tenders → Open–Awarded**. Only builder submissions with TEC quotation **Open** and Builder outcome **Awarded** appear. All active signed-in users can view this register.
2. In **Cards** view, inspect project and builder, awarded date, estimated start date, submitted value, current project link, last chase-up, and awarded-project contact people. Cards sort by recorded awarded date (newest first; missing dates last).
3. Search by project, builder, contact or chase-up; enable **Missing contacts only** to find incomplete contact records.
4. Select **Edit / Add contact** to record an actual awarded date or estimated start date; neither is inferred from quotation deadlines. Enter a manual Project Link if you need to override the URL inherited from a linked Opportunity.
5. Use **Add contact person** to enter multiple people. Each person may have multiple separate phone numbers (**Add phone**) and email addresses (**Add email**). Remove individual entries or people as needed, then select **Save details**. The limits are 20 people and 12 emails / 12 phones per person.
6. Click a phone number to open the device dialler or an email to compose in Outlook on the web. Contact details appear on Cards, in the Calendar selected-day panel, and in the complete Tender Details drawer.
7. Switch to **Calendar** to see Awarded events in **amber** and Estimated Start events in **teal**. **Today** has a separate **blue** highlight in Sydney time. Navigate with arrows or the month picker.
8. Select an event to show its builder's contacts in the panel **beneath the calendar**. Use **View project** to open full Tender Details, or **Edit contact** to change fields. Dates that were not recorded are not shown as calendar events.
9. Select a Card or **View project** to open the existing Tender details and chase history. Tender/Chase-up and Open-Awarded now share the same quotation contacts. Their linked Opportunity shows the same selected people for that builder.

**Project link:** Linked Opportunities provide their current URL automatically. A unique exact project+builder+region match may provide a display-only suggestion, but ambiguous matches are never linked automatically. Clearing a manual URL restores the Opportunity URL when available.

**Tip:** The Calendar keeps the selected-day contact panel below the month grid. Contact details do not appear permanently inside date cells.

### Project Chase-up and follow-up history

1. For a newly submitted builder quote, enter the **Actual submission date** separately from the tender submission deadline. For the first 14 days, **Latest chase-up** shows **Recently Submitted**. After 14 days with no recorded chase-up, it shows **Ready for First Chase-Up**.
2. The first automatic chase-up is set for **9:00 am Sydney time on the first Wednesday after the 14-day period**, with **Repeat every 14 days** enabled. This only applies to quotes with a recorded actual submission date; older quotes without one are unchanged.
3. In **Schedule a chase-up**, choose the next date and time and optionally tick **Repeat automatically every 14 days until Closed or Lost**. Scheduled series advance automatically each fortnight until stopped or deleted.
4. If builder outcome becomes **Unsuccessful**, TEC quote status automatically changes to **Closed**, and all pending follow-ups are cancelled. **Closed** and **Lost** quotes cannot be chased or scheduled; other builders on the same project are unaffected.
5. You can delete your own schedules in **Reminders**. Administrators can also delete a schedule from the quotation. Removing an automatic first-chase series prevents it from being recreated automatically.
6. In the **Chase-up Calendar**, select any date to view that day's agenda in the panel beneath the calendar, including when there are no events.

**Tip:** Chase-up history retains its author; do not overwrite a colleague’s record to add a new contact.

### Linked project access and grouped sorting (v3.8.4)

- On an Opportunity card, **Open Project Chase-up** opens follow-up details. **Open Linked Project** opens the linked Estimator project; where no Estimator is linked, it opens the linked Tender project overview. Both actions use matching button sizes.
- Use **View details → Project journey → Change / unlink** to manage the Estimator connection. Tender-project link changes remain in the details controls.
- Sorting Project Chase-up by any column keeps the same project's builder rows together, including names differing only in case or spacing. Date/value sorts order each project by its earliest/lowest value for ascending, or latest/highest for descending; missing values appear last.
- Pages target 20 submissions but keep whole projects together. A project with more than 20 builder submissions appears on its own page.

### Projects and Builders registers

1. Use Projects for grouped project totals across builders.
2. Use Builders to compare builders’ submissions, wins, values and contact counts. Builders entered only in Opportunities are included.
3. Open a group to examine its connected quotations.

**Lifetime Total Quotes** shows the total quoted value for projects in the current
results. Each project is counted once using its highest builder submission;
individual builder submissions remain separate.

### Calendar, deadlines and reminders

1. Open **Estimator → Estimate Calendar** for submission and review deadlines, or
   **Tenders → Tender Calendar** for Approved Opportunities and Project Chase-up.
   **Open–Awarded → Calendar** shows awards and estimated starts.
2. Use the month arrows, month picker or **Today**. A blue date badge marks today;
   the selected date is highlighted separately. Existing team and event colours
   distinguish the entries. Saturday and Sunday are shaded and labelled **Off
   day** across all calendars; events on those dates remain visible and selectable.
3. Hover over an event, or focus it with the keyboard, for its relevant details:
   project, builder, date, status and available team, cost, contact or follow-up
   information. Press **Escape** to dismiss the preview.
4. Under **Approved opportunities**, Month and Week show every deadline. **Week** runs Monday to Sunday. Use Back, Next or the date picker to change weeks. Select a date for its agenda. In the other calendars, **+ more** opens the full day.
   Select an entry to access its project or follow-up details. Month / Agenda
   switches remain available in the Tender calendars.
5. The Estimator monthly summary reads left to right: **Projects due this month,
   Labour allowance, Total labour price, Total material cost, Total estimate /
   quoted value**. These figures cover that month's submission deadlines.
6. Open **Reminders** to see follow-ups you created. The filters, sidebar count and reminder alerts use your own schedules, including when you sign in as an administrator. To see everyone’s schedules for a tender, open **Project Chase-up** or **Tender Calendar → Project Chase-up**. Older schedules without a recorded creator are available there.

Open the notification bell for new recorded chase-ups, opportunity updates and reminders. Search by the author’s name, project or message, or choose **Chase-ups** to see newly recorded follow-ups. Selecting **View chase-up** opens the tender. Missing notifications for authenticated chase-ups recorded within the last 30 days are recovered automatically; imported history is excluded. Notifications remain individually read/unread; reading one does not complete a reminder.

**Tip:** Desktop notifications may require browser permission; in-app notifications do not.

### Import and export tender registers

1. Use Import Excel in Tenders to preview and merge new or changed submission rows.
2. Check duplicate matches and merged builder records before proceeding.
3. Use Export to download the currently selected register results.

**Tip:** Back up the live database before major imports.

### Opportunities and approvals

Type a project name, builder or scope in the register search. A new search covers all statuses, regions, teams and people. Click a status card to narrow the matches. Click the selected card again to return to all matching statuses.

1. Open Opportunities and add a project with its address, builder, deadline and scope.
2. When choosing **Closing deadline**, a warning shows how many other projects have that date, followed by their assigned teams and counts. Shared assignments show the team names together; **No team assigned** covers projects without a team, including those assigned only to people. It checks the whole register across statuses, teams and regions, excludes deleted/retired records and the project being edited, and counts each Opportunity once. The warning does not prevent saving.
3. On an unassigned card, select **Assign team** beside **View details**. Save the assignment using the existing team/person choices. Assigning a team follows the existing automatic approval rules.
4. After assignment, the card shows the assigned names as text. To change or remove them, open **View details → Assign**. The card action is only for the initial assignment and uses your existing assignment permissions.
5. Use Approved → Need to quote to find approved projects awaiting a quotation.

**Tip:** Opportunity approval is separate from submitting an electrical quotation.

### Create an estimate from an approved opportunity

1. Open an Approved opportunity and go to Project Journey → Estimator project.
2. After a team has been assigned, its members or an administrator can choose **Create Estimate**. For opportunities created by a user with no team, any active team member can also create the estimate for the assigned team. Use Link existing estimate to connect a project already in Estimator.
3. Check the copied project brief, builder, deadline and team before pricing.

**Tip:** This operation is permission-checked and prevents duplicate links.

### Record quotations and outcomes

1. In an Approved opportunity, choose Quoted or Not quoted as appropriate.
2. Connect a quoted opportunity to the corresponding Tender project or Chase-up record.
3. Update the builder’s actual award outcome separately from TEC’s quote result.

**Tip:** Do not treat builder award status as proof TEC won the work.

When adding builder contacts in **New/Edit Opportunity**, the save buttons stay visible at the bottom of the window. Save the Opportunity to keep the contact changes.

### Opportunity analytics

1. Open Opportunities → Analytics to view created, approved, pending quotation, rejected and expired counts.
2. Select month, month-by-month, custom dates or All time.
3. Use Original added date versus Upload/creation date when reconciling imported Excel opportunities.

**Tip:** All signed-in active users can view Analytics; counts use the selected date source.

## Teams, administration and safety

### Accounts, teams and editing access

1. Administrators open **My Profile → Manage Users** to add users, manage roles and team memberships.
2. One account may belong to multiple teams. Team assignment controls access to relevant estimate editing.
3. Each team can have its own default homepage and Estimator usage setting.

**Tip:** Do not share admin credentials. Viewer access and edit access are different.

Sign-in sessions expire after **12 hours by default**, including while you are using the app; your administrator can configure this limit. Sign in again when prompted. Accounts still using a starter password must choose a new password before continuing.

### Application defaults and backups

1. Open **My Profile → App Settings** to set default currency, labour rate, crew size, mark-ups and **D&C Factor**. D&C starts at 0%. Changing the default affects new estimates. Set an existing estimate’s factor in **Rates and mark-ups**.
2. Select Save defaults and check the settings in your next new project.
3. New Estimator and Tender backup downloads are marked **Encrypted** and use `.db.enc`. Older downloads may be marked **Legacy unencrypted**.
4. The server keeps the latest regular backup for each database. Download any recovery copies you need to retain separately.
5. Estimator backups can be restored through the backup controls; restoring replaces newer data and signs everyone out. Tender recovery is performed by the server administrator.

**Recovery:** Ask the server administrator to keep the original encryption key securely and separately from the downloads. Encrypted backups require that key; a lost or different key cannot unlock them. Server recovery instructions are in `OPERATIONS.md`.

Your application has separate Estimator and Tender databases; protect both. Encryption covers new backups. The server's active business databases still require protected hosting storage, and authorized Excel/JSON exports remain readable files.

### Saving, retry and recovery

1. Watch Saved / Saving / Unsaved status in Estimator and Breakdown.
2. If a write fails, do not repeat it blindly: first verify whether the server saved the change.
3. Use revisions, Undo/Redo or authorized backup recovery for mistakes.

**Tip:** When your connection is interrupted, keep the page open until you have verified the saved state.


### Import builder contacts from a screenshot

In New/Edit Opportunity, choose **Builders → Import screenshot**, then paste a cropped contact-list screenshot with Ctrl+V/Cmd+V, drag it into the paste area, or choose a file. Review and correct the detected builder names,
contact people, phones and emails. Wrapped builder headings and split email addresses are joined automatically; unreadable email fragments are flagged for review, not converted into extra contacts. Check spelling against the screenshot, then click **Add reviewed builders & contacts**.
The records are added to the unsaved form; use the persistent Save/Add opportunity
button to commit them. Existing shared contacts are reused where an unambiguous
match exists. Recognition runs inside the browser; no native server OCR setup is needed. If recognition is unavailable, use **Paste or correct recognized text** and **Detect from text**. Hover over agenda entries as well as
month-grid events for project previews.

### Correct an opportunity or builder outcome

Open an opportunity and select **Assign** to update teams and people. The list shows active choices. For an opportunity added by someone with no team, any active team member can manage it immediately, including assigning teams, changing editing access and deleting the opportunity. For a team-created opportunity, members of the creator’s team can manage it.

To correct an accidental quote, open **View details → Unquote** and confirm. The opportunity returns to **Approved → Need to quote**. Unquote removes untouched submissions generated by the quote and their automatic reminders. Existing linked tenders and submissions with later work are detached and kept in Project Chase-up.

In Tenders, saving **Awarded** for a builder marks the other builders on that project **Unsuccessful**, closes their TEC submissions and cancels pending follow-ups. For older projects with conflicting awards, save the confirmed winner to resolve the conflict.

### Existing projects in Project Chase-up

When an existing tender database upgrades to v3.8.16, each missing project gets one Approved opportunity linked to its original builder submissions. In Tenders → Opportunities, select Approved, search for the project name and open its card. Choose Open Project Chase-up to see the original submission and follow-up history. Projects with an existing opportunity name or submission link are skipped to preserve prior decisions.

### Revise a quote for a builder

In Tenders → Opportunities, open an approved opportunity with a linked submission. Under Project documents, choose **Add revision**, tick one or more builders (or choose **Select all**), enter the revision deadline and optionally a revised price, then choose **Save revision**. A price entered here applies to each selected builder. Leaving it blank preserves each existing revision price, or shows Pending for a new revision. Each selected builder’s Project Chase-up details show the revised terms. The Tender Calendar shows each builder’s revision deadline alongside the original closing date. A pending revision is pink. Saving a revised price, including zero, marks that builder’s revision completed and turns its deadline green.

Choose **Manage revisions** to change a builder’s revision, add one for another builder, or turn one off. Turning it off removes its active deadline. The Activity tab retains the change history. The original submitted quote and project closing date stay available for comparison.

If TEC loses with the awarded builder and the remaining linked submissions are closed, the opportunity’s Final outcome shows Lost.
