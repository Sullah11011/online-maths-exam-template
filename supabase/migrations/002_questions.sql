-- SAMPLE PAPER: 10 questions, one for each topic. Replace them with your own.
-- Use as many questions as you like; the exam time is 3 minutes for each one.
-- kind: mcq | fill | number | word.  answer: the option id for mcq, or the number as text.
-- IMPORTANT: once you add your real questions, keep your repository PRIVATE.
insert into public.questions (q, topic, kind, marks, prompt, options, art, unit, answer) values
(1,'Addition and subtraction','number',10,'What is 120 + 30?',null,null,null,'150'),
(2,'Multiplication and division','mcq',10,'Look at the rows of stars. Which sum matches the picture?','[{"id":"a","text":"2 × 3 = 6"},{"id":"b","text":"2 + 3 = 5"},{"id":"c","text":"3 × 3 = 9"}]','{"type":"stars","rows":2,"cols":3,"alt":"2 rows of stars. There are 3 stars in each row."}',null,'a'),
(3,'Number names and place value','fill',10,'Fill in the blank. 200 + 10 + 9 = ____',null,null,null,'219'),
(4,'Greater than, less than, equal to','mcq',10,'Which sign goes in the box? 81 ☐ 18','[{"id":"a","text":"> (greater than)"},{"id":"b","text":"< (less than)"},{"id":"c","text":"= (equal to)"}]',null,null,'a'),
(5,'Fractions','mcq',10,'What fraction of the circle is coloured orange?','[{"id":"a","text":"1/3"},{"id":"b","text":"1/2"},{"id":"c","text":"2/3"}]','{"type":"pie","parts":2,"on":1,"alt":"A circle cut into 2 equal parts. 1 part is coloured orange."}',null,'b'),
(6,'Shapes','number',10,'How many sides does this shape have?',null,'{"type":"polygon","sides":5,"alt":"A pentagon."}','sides','5'),
(7,'Measurement','mcq',10,'What time does the clock show?','[{"id":"a","text":"12:09"},{"id":"b","text":"9:00"},{"id":"c","text":"10:00"}]','{"type":"clock","h":9,"m":0,"alt":"A clock. The short hand points to 9. The long hand points to 12."}',null,'b'),
(8,'Money','number',10,'How much money is this altogether?',null,'{"type":"money","items":[20,20,5],"alt":"Money: 20 rupees, 20 rupees and 5 rupees."}','rupees','45'),
(9,'Word problems','word',10,'Zain has 12 marbles. He gives 4 to his brother. How many marbles does he have left?',null,null,'marbles','8'),
(10,'Patterns','fill',10,'What number comes next? 3, 6, 9, 12, ____',null,null,null,'15');
